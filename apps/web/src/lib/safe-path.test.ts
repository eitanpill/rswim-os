import { describe, expect, it } from 'vitest';
import { safeInternalPath } from './safe-path';

describe('safeInternalPath', () => {
  it('keeps a path on this site, with its query and fragment', () => {
    expect(safeInternalPath('/')).toBe('/');
    expect(safeInternalPath('/admin/families')).toBe('/admin/families');
    expect(safeInternalPath('/invite/AbC_-123?from=wa#top')).toBe('/invite/AbC_-123?from=wa#top');
    expect(safeInternalPath('/billing/card?card=saved', '/billing')).toBe(
      '/billing/card?card=saved',
    );
  });

  it('returns the path the way a browser reads it', () => {
    expect(safeInternalPath('/admin/../parent')).toBe('/parent');
    expect(safeInternalPath('/a/./b')).toBe('/a/b');
    expect(safeInternalPath('/חיפוש?q=שלום')).toBe(
      '/%D7%97%D7%99%D7%A4%D7%95%D7%A9?q=%D7%A9%D7%9C%D7%95%D7%9D',
    );
  });

  it('falls back for anything that is not a path on this site', () => {
    for (const bad of [
      '',
      'admin',
      'https://elsewhere.example/admin',
      '//elsewhere.example',
      '/\\elsewhere.example',
      '/\\/elsewhere.example',
      '/\t/elsewhere.example',
      '/\n/elsewhere.example',
      '/..//elsewhere.example',
      '/a/../..//elsewhere.example/b',
      '/.//elsewhere.example',
      'javascript:alert(1)',
      ' /admin',
      `/${'a'.repeat(2048)}`,
    ])
      expect(safeInternalPath(bad), JSON.stringify(bad)).toBe('/');
  });

  it('falls back for a value that is not text', () => {
    for (const bad of [null, undefined, 7, ['/admin'], { path: '/admin' }])
      expect(safeInternalPath(bad)).toBe('/');
    expect(safeInternalPath(null, '/billing')).toBe('/billing');
    expect(safeInternalPath('//elsewhere.example', '/billing')).toBe('/billing');
  });
});
