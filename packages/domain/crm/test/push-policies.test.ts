import { describe, expect, it } from 'vitest';
import type { GhlOpportunity } from '@rswim/integrations';
import {
  movedHereSince,
  opportunityIn,
  parseStageMap,
  placeFor,
  pushTarget,
  stageMapFrom,
  stagePushOn,
  type GhlStageMap,
} from '../src/push-policies';

const pipelines = [
  {
    id: 'p1',
    name: 'לידים',
    stages: ['חדש', 'בשיחה', 'ניסיון', 'נרשם', 'אבוד'],
    stageIds: ['s-new', 's-talk', 's-trial', 's-joined', 's-lost'],
  },
  { id: 'p-old', name: 'ישן', stages: ['א'] },
];

const map: GhlStageMap = {
  pipelineId: 'p1',
  pipeline: 'לידים',
  stages: {
    talking: { id: 's-talk', name: 'בשיחה' },
    trial_booked: { id: 's-trial', name: 'ניסיון' },
    joined: { id: 's-joined', name: 'נרשם' },
    lost: { id: 's-lost', name: 'אבוד' },
  },
  wonOnJoin: true,
};

const opp = (o: Partial<GhlOpportunity>): GhlOpportunity => ({
  contactId: 'c1',
  pipeline: 'לידים',
  stage: 'בשיחה',
  status: 'open',
  ...o,
});

describe('the owner maps our lead stages to a GHL pipeline', () => {
  it('builds the map from the stages the last check found, skipping stages left unmapped', () => {
    const r = stageMapFrom(pipelines, {
      pipelineId: 'p1',
      wonOnJoin: false,
      new: '',
      talking: 's-talk',
      lost: 's-lost',
    });
    expect(r).toEqual({
      ok: true,
      map: {
        pipelineId: 'p1',
        pipeline: 'לידים',
        stages: { talking: { id: 's-talk', name: 'בשיחה' }, lost: { id: 's-lost', name: 'אבוד' } },
        wonOnJoin: false,
      },
    });
  });

  it('refuses a pipeline the check did not find, an old check, a strange stage, or nothing mapped', () => {
    expect(stageMapFrom(null, { pipelineId: 'p1', wonOnJoin: false })).toEqual({
      ok: false,
      error: 'noPipeline',
    });
    expect(stageMapFrom(pipelines, { pipelineId: 'p-old', wonOnJoin: false, new: 'x' })).toEqual({
      ok: false,
      error: 'checkAgain',
    });
    expect(
      stageMapFrom(pipelines, { pipelineId: 'p1', wonOnJoin: false, joined: 'other' }),
    ).toEqual({ ok: false, error: 'unknownStage' });
    expect(stageMapFrom(pipelines, { pipelineId: 'p1', wonOnJoin: true })).toEqual({
      ok: false,
      error: 'nothingMapped',
    });
  });

  it('names a stage whose name is missing with an empty name', () => {
    const r = stageMapFrom([{ id: 'p', name: 'P', stages: [], stageIds: ['s'] }], {
      pipelineId: 'p',
      wonOnJoin: false,
      new: 's',
    });
    expect(r.ok && r.map.stages.new).toEqual({ id: 's', name: '' });
  });

  it('reads a stored map, and nothing from what is not one', () => {
    expect(parseStageMap(map)).toEqual(map);
    expect(parseStageMap(null)).toBeNull();
    expect(parseStageMap({ pipelineId: '' })).toBeNull();
  });
});

describe('when a run writes stages to GHL', () => {
  const on = { writeBack: true, sync: true, stagePush: true, stageMap: map };
  it('only with writing allowed, the sync on, the switch on and a map', () => {
    expect(stagePushOn(on)).toBe(true);
    expect(stagePushOn({ ...on, writeBack: false })).toBe(false);
    expect(stagePushOn({ ...on, sync: false })).toBe(false);
    expect(stagePushOn({ ...on, stagePush: false })).toBe(false);
    expect(stagePushOn({ ...on, stageMap: null })).toBe(false);
  });
});

describe('where a lead goes in GHL', () => {
  it('a mapped stage is a place, won on joining when the owner chose so, lost when lost', () => {
    expect(placeFor(map, 'talking')).toEqual({
      stageId: 's-talk',
      status: 'open',
      place: 'לידים / בשיחה / open',
    });
    expect(placeFor(map, 'joined')?.status).toBe('won');
    expect(placeFor({ ...map, wonOnJoin: false }, 'joined')?.status).toBe('open');
    expect(placeFor(map, 'lost')).toEqual({
      stageId: 's-lost',
      status: 'lost',
      place: 'לידים / אבוד / lost',
    });
    expect(placeFor(map, 'new')).toBeNull();
  });

  it('moves a lead whose place differs, and leaves one already there or unmapped', () => {
    expect(
      pushTarget({ stage: 'trial_booked', ghlStage: 'לידים / בשיחה / open' }, map, null),
    ).toEqual({ stageId: 's-trial', status: 'open', place: 'לידים / ניסיון / open' });
    expect(
      pushTarget({ stage: 'talking', ghlStage: 'לידים / בשיחה / open' }, map, null),
    ).toBeNull();
    expect(pushTarget({ stage: 'new', ghlStage: null }, map, null)).toBeNull();
  });

  it('never pulls back a contact GHL counts a customer, unless the lead joined', () => {
    const won = opp({ status: 'won', stage: 'נרשם' });
    expect(pushTarget({ stage: 'talking', ghlStage: null }, map, won)).toBeNull();
    expect(pushTarget({ stage: 'joined', ghlStage: 'לידים / נרשם / open' }, map, won)?.status).toBe(
      'won',
    );
    expect(pushTarget({ stage: 'lost', ghlStage: null }, map, opp({}))?.place).toBe(
      'לידים / אבוד / lost',
    );
  });
});

describe('the office moved the lead here since the last run', () => {
  const run = new Date('2026-12-22T07:00:00Z');
  it('only a move after the last run counts', () => {
    expect(movedHereSince(new Date('2026-12-22T07:10:00Z'), run)).toBe(true);
    expect(movedHereSince(run, run)).toBe(false);
    expect(movedHereSince(null, run)).toBe(false);
    expect(movedHereSince(new Date('2026-12-22T07:10:00Z'), null)).toBe(false);
  });
});

describe('the opportunity a lead follows', () => {
  it('is the one in the mapped pipeline when there is one, else the one anywhere', () => {
    const elsewhere = opp({ pipeline: 'אחר', stage: 'x' });
    const inMap = opp({ stage: 'ניסיון' });
    const other = opp({ contactId: 'c2', pipeline: 'אחר' });
    const anywhere = new Map([
      ['c1', elsewhere],
      ['c2', other],
    ]);
    const of = opportunityIn('לידים', [elsewhere, inMap, other], anywhere);
    expect(of('c1')).toBe(inMap);
    expect(of('c2')).toBe(other);
    expect(of('c3')).toBeUndefined();
    expect(opportunityIn(null, [inMap], anywhere)('c1')).toBe(elsewhere);
  });
});
