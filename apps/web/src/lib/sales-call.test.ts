import { describe, expect, it } from 'vitest';
import { salesCalendarUrl } from './sales-call';

describe('salesCalendarUrl', () => {
  it('splits the name and fills the phone', () => {
    const url = new URL(salesCalendarUrl(' דנה  בן דוד ', '+972500000001'));
    expect(url.origin).toBe('https://api.leadconnectorhq.com');
    expect(url.searchParams.get('first_name')).toBe('דנה');
    expect(url.searchParams.get('last_name')).toBe('בן דוד');
    expect(url.searchParams.get('phone')).toBe('+972500000001');
  });
});
