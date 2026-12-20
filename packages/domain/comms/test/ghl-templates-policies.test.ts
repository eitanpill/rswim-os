/** WhatsApp templates through GHL: our fixed names, the text our setup pastes, the values sent, and the linking. */
import { describe, expect, it } from 'vitest';
import {
  ghlFieldKey,
  ghlFieldValues,
  ghlTemplateDraft,
  ghlTemplateLinks,
  ghlTemplateName,
} from '../src/policies';

describe('GHL templates', () => {
  it('names each message by its key and language, and each value by a contact field', () => {
    expect(ghlTemplateName('trial_reminder', 'he')).toBe('aqua_trial_reminder_he');
    expect(ghlFieldKey('payment_link')).toBe('aqua_payment_link');
  });

  it("writes the business's name in and every other value as a contact field", () => {
    expect(
      ghlTemplateDraft({
        key: 'trial_confirmation',
        locale: 'he',
        body: ' שלום {{guardian_name}}, נתראה ב{{date}}. {{school_name}} ',
        school: ' גלים ',
      }),
    ).toEqual({
      name: 'aqua_trial_confirmation_he',
      text: 'שלום {{contact.aqua_guardian_name}}, נתראה ב{{contact.aqua_date}}. גלים',
      fields: ['guardian_name', 'date'],
    });
    // No name to write in: it stays a field like the rest.
    expect(
      ghlTemplateDraft({ key: 'k', locale: 'en', body: 'Hi {{school_name}}!', school: '' }),
    ).toEqual({
      name: 'aqua_k_en',
      text: 'Hi {{contact.aqua_school_name}}!',
      fields: ['school_name'],
    });
  });

  it("sends the values its text uses, never the business's name, and an empty one as empty", () => {
    expect(
      ghlFieldValues('{{guardian_name}} {{date}} {{time}} {{school_name}}', {
        guardian_name: 'דנה',
        date: 21,
        time: '',
        school_name: 'גלים',
        extra: 'x',
      }),
    ).toEqual({ aqua_guardian_name: 'דנה', aqua_date: '21', aqua_time: '' });
    expect(ghlFieldValues('{{date}} {{venue}}', { venue: null })).toEqual({
      aqua_date: '',
      aqua_venue: '',
    });
    expect(ghlFieldValues('{{date}}', null)).toEqual({ aqua_date: '' });
  });

  it('ties a message to its template by name, keeps one tied by hand, and replaces one GHL lost', () => {
    const ours = [
      { id: '1', key: 'a', locale: 'he', ghlTemplateId: null },
      { id: '2', key: 'a', locale: 'en', ghlTemplateId: null },
      { id: '3', key: 'b', locale: 'he', ghlTemplateId: 'by-hand' },
      { id: '4', key: 'c', locale: 'he', ghlTemplateId: 'gone' },
      { id: '5', key: 'd', locale: 'he', ghlTemplateId: null },
      { id: '6', key: 'e', locale: 'he', ghlTemplateId: 'g-e' },
    ];
    const theirs = [
      { id: 'g-a', name: 'aqua_a_he' },
      { id: 'g-a-en', name: 'aqua_a_en' },
      { id: 'by-hand', name: 'Reut reminder' },
      { id: 'g-b', name: 'aqua_b_he' },
      { id: 'g-c', name: 'aqua_c_he' },
      { id: 'g-e', name: 'aqua_e_he' },
    ];
    expect(ghlTemplateLinks(ours, theirs)).toEqual([
      { id: '1', ghlTemplateId: 'g-a' },
      { id: '2', ghlTemplateId: 'g-a-en' },
      { id: '4', ghlTemplateId: 'g-c' },
    ]);
    expect(ghlTemplateLinks(ours, [])).toEqual([]);
  });
});
