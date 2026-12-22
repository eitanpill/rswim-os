import { describe, expect, it } from 'vitest';
import { arboxLeadOf, arboxLeadStage, arboxLeadsOf } from '../src/arbox-lead-policies';

describe('Arbox leads', () => {
  it('reads the stage from the business’s own status words', () => {
    expect(arboxLeadStage('')).toBe('new');
    expect(arboxLeadStage('חדש')).toBe('new');
    expect(arboxLeadStage('New')).toBe('new');
    expect(arboxLeadStage('new lead')).toBe('new');
    expect(arboxLeadStage('נקבע שיעור ניסיון')).toBe('trial_booked');
    expect(arboxLeadStage('Trial booked')).toBe('trial_booked');
    expect(arboxLeadStage('בטיפול')).toBe('talking');
  });

  it('makes a lead of a row with a name or a phone, noting what Arbox knew', () => {
    expect(
      arboxLeadOf({
        first_name: 'שירה',
        last_name: 'אברהם',
        phone: '050-0000401',
        lead_status: 'חדש',
        lead_source: 'פייסבוק',
        location_name: 'בריכת ההדר',
        email: 'shira@example.com',
      }),
    ).toEqual({
      name: 'שירה אברהם',
      phoneE164: '+972500000401',
      stage: 'new',
      note: 'מ-Arbox · מקור: פייסבוק · סטטוס: חדש · סניף: בריכת ההדר · shira@example.com',
    });
    expect(arboxLeadOf({ full_name: 'דן', additional_phone: 500000402, status: 'ניסיון' })).toEqual(
      {
        name: 'דן',
        phoneE164: '+972500000402',
        stage: 'trial_booked',
        note: 'מ-Arbox · סטטוס: ניסיון',
      },
    );
    expect(arboxLeadOf({ phone: '0500000403' })?.name).toBeNull();
    expect(arboxLeadOf({ first_name: 'בלי טלפון' })).toMatchObject({
      phoneE164: null,
      note: 'מ-Arbox',
    });
    expect(arboxLeadOf({ phone: 'abc', full_name: null })).toBeNull();
  });

  it('keeps one lead per phone', () => {
    const leads = arboxLeadsOf([
      { first_name: 'א', phone: '0500000401' },
      { first_name: 'ב', phone: '+972500000401' },
      {},
      { first_name: 'ג' },
      { first_name: 'ד' },
    ]);
    expect(leads.map((l) => l.name)).toEqual(['א', 'ג', 'ד']);
  });
});
