import { describe, expect, it } from 'vitest';
import { IMPORT_CATALOG, IMPORT_DESTINATIONS, type ImportMapping } from '@rswim/contracts';
import {
  ContactTokens,
  destinationOfHeader,
  destinationsFor,
  elsewhereByRules,
  isIsraeliId,
  withElsewhere,
} from '../src';

describe('the system catalog', () => {
  it('lists every place once, each for at least one kind of business', () => {
    expect(new Set(IMPORT_DESTINATIONS).size).toBe(IMPORT_DESTINATIONS.length);
    for (const d of IMPORT_DESTINATIONS)
      expect(IMPORT_CATALOG[d].verticals.length).toBeGreaterThan(0);
  });
  it('gives a club no swim-school places and a school no divers', () => {
    expect(destinationsFor('freediving')).not.toContain('child');
    expect(destinationsFor('freediving')).toContain('diver');
    expect(destinationsFor('swim')).not.toContain('diver');
  });
});

describe('where a column belongs', () => {
  it('knows a place by its exact hint, or by the longest hint inside the header', () => {
    expect(destinationOfHeader('סוג מנוי', 'swim')).toBe('pricePlan');
    expect(destinationOfHeader('סטטוס שולם', 'swim')).toBe('paymentStatus');
    expect(destinationOfHeader('הצהרת בריאות ', 'swim')).toBe('consent');
    expect(destinationOfHeader('רקע בשחייה של הילד', 'swim')).toBe('swimBackground');
    expect(destinationOfHeader('', 'swim')).toBeNull();
    expect(destinationOfHeader('צבע אהוב', 'swim')).toBeNull();
    expect(destinationOfHeader('גיל', 'freediving')).toBeNull();
  });
  it('places only the columns the kind did not take', () => {
    const headers = ['שם הילד', 'גיל', 'סוג מנוי', 'צבע'];
    const mapping: ImportMapping = { '0': 'childFullName', '1': '', '2': '', '3': '' };
    expect(elsewhereByRules(headers, mapping, 'swim')).toEqual({ '1': 'age', '2': 'pricePlan' });
  });
  it("adds Claude's places where the rules had none, never over a field or an unknown place", () => {
    const mapping: ImportMapping = { '0': 'childFullName', '1': '', '2': '', '3': '' };
    expect(
      withElsewhere(
        { '1': 'age' },
        { '0': 'note', '1': 'pricePlan', '2': 'equipment', '3': 'diver', '9': 'note' },
        mapping,
        'swim',
      ),
    ).toEqual({ '1': 'age', '2': 'equipment' });
    expect(withElsewhere({}, undefined, mapping, 'swim')).toEqual({});
  });
});

describe('contact details stay in the code', () => {
  it('checks an Israeli ID number', () => {
    expect(isIsraeliId('000000018')).toBe(true);
    expect(isIsraeliId('18')).toBe(false);
    expect(isIsraeliId('123456789')).toBe(false);
    expect(isIsraeliId('12345678a')).toBe(false);
  });
  it('replaces phones, emails and ID numbers with tokens that stay the same across sheets', () => {
    const t = new ContactTokens();
    expect(t.cell('דנה 050-111-2222, Dana@Example.com')).toBe('דנה [phone#1], [email#1]');
    expect(t.cell('0501112222 / dana@example.com / 000000018')).toBe(
      '[phone#1] / [email#1] / [id#1]',
    );
    expect(t.rows([['501112222', 'רון'], ['']])).toEqual([['[phone#1]', 'רון'], ['']]);
    expect(t.cell('16:20 גילאי 8-9 שנה 2026-2027 12345')).toBe(
      '16:20 גילאי 8-9 שנה 2026-2027 12345',
    );
    expect(t.value('[phone#1]')).toBe('050-111-2222');
    expect(t.value('[phone#9]')).toBeNull();
    expect(t.found).toEqual({ phone: 1, email: 1, id: 1 });
  });
});
