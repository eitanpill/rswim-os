import { describe, expect, it } from 'vitest';
import {
  displayPhoneIL,
  AppClaims,
  BotAudienceInput,
  canEnterSurface,
  DomainEventEnvelope,
  hasPermission,
  DEFAULT_DIVE_RULES,
  homeSurface,
  ORG_ROLES,
  resolveDiveRules,
  DiverFilterSchema,
  PhoneE164,
  SIGNATURE_PAD,
  SignatureStrokes,
  toE164IL,
} from '../src';

describe('surfaces', () => {
  it('lets only owner/admin into the admin surface', () => {
    expect(canEnterSurface('owner', 'admin')).toBe(true);
    expect(canEnterSurface('admin', 'admin')).toBe(true);
    expect(canEnterSurface('instructor', 'admin')).toBe(false);
    expect(canEnterSurface('parent', 'admin')).toBe(false);
  });
  it('keeps staff out of the parent portal', () => {
    expect(canEnterSurface('parent', 'parent')).toBe(true);
    expect(canEnterSurface('owner', 'parent')).toBe(false);
  });
  it('maps every role to a home surface', () => {
    const homes = Object.fromEntries(ORG_ROLES.map((r) => [r, homeSurface(r)]));
    expect(homes).toEqual({
      owner: 'admin',
      admin: 'admin',
      instructor: 'instructor',
      escort: 'transport',
      accountant: 'accountant',
      parent: 'parent',
      institution_contact: null,
    });
  });
  it("sends a freediving club's people to the club surface", () => {
    const homes = Object.fromEntries(ORG_ROLES.map((r) => [r, homeSurface(r, 'freediving')]));
    expect(homes).toEqual({
      owner: 'dive',
      admin: 'dive',
      instructor: 'dive',
      escort: 'transport',
      accountant: 'accountant',
      parent: 'dive',
      institution_contact: null,
    });
  });
});

describe('dive rules', () => {
  it('fills a stored version from the defaults', () => {
    expect(resolveDiveRules(null)).toEqual(DEFAULT_DIVE_RULES);
    const r = resolveDiveRules({ sea: { max_wind_kts: 18 }, ratio: { course: 3 } });
    expect(r.sea.max_wind_kts).toBe(18);
    expect(r.sea.caution_wind_kts).toBe(DEFAULT_DIVE_RULES.sea.caution_wind_kts);
    expect(r.ratio.course).toBe(3);
    expect(r.gear).toEqual(DEFAULT_DIVE_RULES.gear);
  });
});

describe('diver list filters', () => {
  it('reads URL values, treats blanks as no filter and ignores values it does not know', () => {
    expect(
      DiverFilterSchema.parse({
        q: ' דנה ',
        level: '3',
        origin: 'eilat',
        balance: 'owes',
        tag: 'vip',
      }),
    ).toEqual({ q: 'דנה', level: 3, origin: 'eilat', balance: 'owes', tag: 'vip', sort: 'value' });
    expect(DiverFilterSchema.parse({ q: '', level: '', pass: '', sort: '' })).toEqual({
      sort: 'value',
    });
    expect(
      DiverFilterSchema.parse({
        level: '9',
        pass: 'gold',
        tag: 'DROP TABLE',
        sort: 'x',
        medical: null,
      }),
    ).toEqual({ sort: 'value' });
    expect(DiverFilterSchema.parse({ sort: 'pb', activity: 'never' })).toEqual({
      sort: 'pb',
      activity: 'never',
    });
  });
});

describe('hasPermission', () => {
  it('grants everything to owners and only listed permissions to others', () => {
    expect(hasPermission('owner', [], 'payroll.write')).toBe(true);
    expect(hasPermission('admin', ['billing.read'], 'billing.read')).toBe(true);
    expect(hasPermission('admin', ['billing.read'], 'payroll.read')).toBe(false);
  });
});

describe('AppClaims', () => {
  it('parses hook output and defaults permissions', () => {
    const c = AppClaims.parse({
      sub: '0190a3a0-0000-7000-8000-000000000001',
      org_id: '0190a3a0-0000-7000-8000-000000000002',
      app_role: 'instructor',
    });
    expect(c.permissions).toEqual([]);
    expect(c.is_platform_admin).toBe(false);
  });
  it('rejects unknown roles', () => {
    expect(() =>
      AppClaims.parse({
        sub: '0190a3a0-0000-7000-8000-000000000001',
        org_id: null,
        app_role: 'god',
      }),
    ).toThrow();
  });
});

describe('DomainEventEnvelope', () => {
  it('requires dotted event types', () => {
    const base = {
      id: '0190a3a0-0000-7000-8000-000000000001',
      organizationId: '0190a3a0-0000-7000-8000-000000000002',
      payload: {},
      idempotencyKey: 'k',
      occurredAt: '2026-10-01T10:00:00+03:00',
    };
    expect(DomainEventEnvelope.safeParse({ ...base, type: 'core.ping' }).success).toBe(true);
    expect(DomainEventEnvelope.safeParse({ ...base, type: 'ping' }).success).toBe(false);
  });
});

describe('phones', () => {
  it('normalises Israeli formats to E.164', () => {
    expect(toE164IL('050-123-4567')).toBe('+972501234567');
    expect(toE164IL('972501234567')).toBe('+972501234567');
    expect(toE164IL('+972 50 123 4567')).toBe('+972501234567');
    expect(toE164IL('02-6123456')).toBe('+97226123456');
    expect(toE164IL('12345')).toBeNull();
  });
  it('reads a mobile a spreadsheet stripped of its leading 0', () => {
    expect(toE164IL('501234567')).toBe('+972501234567');
    expect(toE164IL('401234567')).toBeNull();
  });
  it('validates with a Hebrew error', () => {
    expect(PhoneE164.parse('0501234567')).toBe('+972501234567');
    const r = PhoneE164.safeParse('abc');
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('מספר טלפון לא תקין');
  });
  it('shows a number the way people write it', () => {
    expect(displayPhoneIL('+972501234567')).toBe('050-123-4567');
    expect(displayPhoneIL('+97226123456')).toBe('02-612-3456');
    expect(displayPhoneIL('+14155550100')).toBe('+14155550100');
  });
});

describe('bot audience checkboxes', () => {
  it('reads a ticked box as on and anything else as off', () => {
    expect(BotAudienceInput.parse({ families: 'on', leads: 'on' })).toEqual({
      families: true,
      leads: true,
    });
    expect(BotAudienceInput.parse({ families: true })).toEqual({ families: true, leads: false });
    expect(BotAudienceInput.parse({ families: 'off', leads: '' })).toEqual({
      families: false,
      leads: false,
    });
  });
});

describe('drawn signature', () => {
  const stroke = (points: number): [number, number][] =>
    Array.from({ length: points }, (_, i) => [i % SIGNATURE_PAD.width, i % SIGNATURE_PAD.height]);
  const reason = (value: unknown) => SignatureStrokes.safeParse(value).error?.issues[0]?.message;

  it('accepts strokes drawn on the pad', () => {
    expect(SignatureStrokes.parse([stroke(5), stroke(3)])).toHaveLength(2);
  });
  it('asks again for a dot or a line too short to be a signature', () => {
    expect(reason([stroke(7)])).toBe('dive.errors.signatureMissing');
    expect(reason([])).toBeDefined();
  });
  it('refuses more points in total than the pad records', () => {
    expect(reason([stroke(SIGNATURE_PAD.maxPoints), stroke(1)])).toBe(
      'dive.errors.signatureMissing',
    );
  });
  it('refuses a point outside the pad', () => {
    expect(SignatureStrokes.safeParse([[...stroke(8), [SIGNATURE_PAD.width + 1, 0]]]).success).toBe(
      false,
    );
  });
});
