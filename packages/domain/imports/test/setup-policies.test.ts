import { describe, expect, it } from 'vitest';
import {
  groupKey,
  planSetup,
  readGroupText,
  sheetGroupText,
  type SetupKnown,
} from '../src/setup-policies';

const KNOWN: SetupKnown = {
  venues: [
    { id: 'v1', name: 'גבעת זאב' },
    { id: 'v2', name: 'אלון שבות' },
  ],
  levels: [
    { id: 'l1', name: 'מתקדמים', programId: 'p1' },
    { id: 'l2', name: 'מתחילים', programId: 'p1' },
  ],
  staff: [
    { id: 's1', name: 'דנה לוי' },
    { id: 's2', name: 'יוסי כהן' },
    { id: 's3', name: 'יוסי מזרחי' },
  ],
  groups: [{ id: 'g1', name: 'מתקדמים א', weekday: 2, startsAt: '17:00:00', venueId: 'v1' }],
};

describe('readGroupText', () => {
  it('reads a day letter, an hour, a place and a level', () => {
    expect(readGroupText("ג' 17:00 גבעת זאב מתקדמים", KNOWN)).toEqual({
      weekday: 2,
      startsAt: '17:00',
      venueId: 'v1',
      venueName: 'גבעת זאב',
      levelId: 'l1',
      staffId: null,
      levelName: 'מתקדמים',
      staffName: null,
      staffWord: null,
    });
  });

  it('reads a day word, an hour with a dot, an instructor by full or only first name', () => {
    expect(readGroupText('יום רביעי בשעה 9.30 עם דנה', KNOWN)).toMatchObject({
      weekday: 3,
      startsAt: '09:30',
      staffId: 's1',
      staffName: 'דנה לוי',
      // Read from the first name alone: the brain asks the owner.
      staffWord: 'דנה',
      venueId: null,
      venueName: null,
    });
    expect(readGroupText('שבת 10:00 יוסי כהן', KNOWN)).toMatchObject({
      staffId: 's2',
      staffWord: null,
    });
    // Two instructors called יוסי: the first name alone names nobody, and is left as the place's words.
    expect(readGroupText('ראשון 10:00 יוסי', KNOWN)).toMatchObject({
      staffId: null,
      venueName: 'יוסי',
    });
  });

  it('takes "יום ה" without a geresh but not a lone ו', () => {
    expect(readGroupText('יום ה 16:15', KNOWN).weekday).toBe(4);
    expect(readGroupText('ו 16:15', KNOWN).weekday).toBeNull();
    expect(readGroupText('ש׳ 08:00', KNOWN).weekday).toBe(6);
  });

  it('keeps new words as the name of a new place', () => {
    expect(readGroupText("ב' 18:00 בריכת אפרת מתחילים", KNOWN)).toMatchObject({
      weekday: 1,
      venueId: null,
      venueName: 'בריכת אפרת',
      levelId: 'l2',
    });
  });

  it('reads nothing from plain words', () => {
    expect(readGroupText('דולפינים', KNOWN)).toMatchObject({
      weekday: null,
      startsAt: null,
      venueName: 'דולפינים',
    });
  });

  it('does not take words about who the group is for, or a lone number, as a place', () => {
    expect(readGroupText("ג' 17:00 מתקדמים 2", { ...KNOWN, levels: [] })).toMatchObject({
      venueName: null,
      levelId: null,
    });
  });
});

describe('planSetup', () => {
  it('matches a group the school has by day, hour and place, and plans the rest', () => {
    const plan = planSetup(
      [
        { text: "ג' 17:00 גבעת זאב", children: 2 },
        { text: 'ג 17:00 גבעת זאב', children: 1 },
        { text: "ב' 18:00 בריכת אפרת מתחילים", children: 3 },
        { text: "ד' 18:00 בריכת אפרת", children: 1 },
        { text: 'דולפינים', children: 4 },
      ],
      KNOWN,
    );
    expect(plan.groups.map((g) => [g.groupId, g.missing, g.children])).toEqual([
      // Written with and without the geresh: one group.
      ['g1', [], 3],
      [null, [], 3],
      [null, [], 1],
      [null, ['day', 'time'], 4],
    ]);
    expect(plan.venues).toEqual([{ name: 'בריכת אפרת', groups: 2 }]);
    expect(plan.placement.get('ג 17 00 גבעת זאב')).toBe('g1');
    expect(plan.placement.get('ב 18 00 בריכת אפרת מתחילים')).toBe(
      `new:${groupKey("ב' 18:00 בריכת אפרת מתחילים")}`,
    );
    expect(plan.placement.has('דולפינים')).toBe(false);
  });

  it('adds up children of the same text, meets at the only place, and leaves out what the owner turned off', () => {
    const one: SetupKnown = { ...KNOWN, venues: [{ id: 'v1', name: 'גבעת זאב' }], groups: [] };
    const plan = planSetup(
      [
        { text: "ה' 16:00", children: 1 },
        { text: 'ה׳ 16:00', children: 2 },
        { text: "א' 16:00", children: 1 },
      ],
      one,
      new Set([groupKey("א' 16:00")]),
    );
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups[0]).toMatchObject({ venueId: 'v1', venueName: 'גבעת זאב', children: 3 });
    expect(plan.groups[1]?.off).toBe(true);
    expect(plan.placement.size).toBe(1);
    expect(plan.venues).toEqual([]);
    // Without any place known, a text that names none is missing its place.
    const none = planSetup([{ text: "ה' 16:00", children: 1 }], { ...one, venues: [] });
    expect(none.groups[0]?.missing).toEqual(['place']);
  });

  it('two groups the school has at that hour are not guessed between', () => {
    const twice: SetupKnown = {
      ...KNOWN,
      groups: [
        ...KNOWN.groups,
        { id: 'g2', name: 'אחר', weekday: 2, startsAt: '17:00:00', venueId: 'v1' },
      ],
    };
    const plan = planSetup([{ text: "ג' 17:00 גבעת זאב", children: 1 }], twice);
    expect(plan.groups[0]?.groupId).toBeNull();
  });
});

describe('sheetGroupText', () => {
  it('takes a sheet named by a day or an hour as a group', () => {
    expect(sheetGroupText('שלישי 17.00')).toBe('שלישי 17.00');
    expect(sheetGroupText('17.00')).toBe('17.00');
    expect(sheetGroupText('הורים')).toBeNull();
    expect(sheetGroupText(null)).toBeNull();
  });
});

describe('the instructor the owner said is someone else', () => {
  it('opens the group without the instructor read from a first name', () => {
    const text = "ד' 16:00 גבעת זאב דנה";
    const guessed = planSetup([{ text, children: 2 }], KNOWN);
    expect(guessed.groups[0]).toMatchObject({ staffId: 's1', staffWord: 'דנה' });
    const no = planSetup([{ text, children: 2 }], KNOWN, new Set(), new Set([groupKey(text)]));
    expect(no.groups[0]).toMatchObject({ staffId: null, staffName: null, staffWord: null });
    // The rest of the reading stands.
    expect(no.groups[0]).toMatchObject({ weekday: 3, startsAt: '16:00', venueId: 'v1' });
  });
});
