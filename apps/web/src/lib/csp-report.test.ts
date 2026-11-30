import { describe, expect, it } from 'vitest';
import { CSP_REPORT_MAX_BYTES, summarizeCspReport } from './csp-report';

const report = (fields: Record<string, unknown>) =>
  JSON.stringify({
    'csp-report': {
      'document-uri': 'https://app.example/admin/families?q=cohen',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://cdn.elsewhere.example/widget.js?id=7',
      disposition: 'report',
      ...fields,
    },
  });

describe('summarizeCspReport', () => {
  it('keeps the rule, the other site and the page, without query strings', () => {
    expect(summarizeCspReport(report({}))).toEqual({
      directive: 'script-src-elem',
      blocked: 'https://cdn.elsewhere.example',
      page: '/admin/families',
    });
  });

  it('names the kind of thing when it is not a site', () => {
    expect(summarizeCspReport(report({ 'blocked-uri': 'inline' }))?.blocked).toBe('inline');
    expect(summarizeCspReport(report({ 'blocked-uri': 'eval' }))?.blocked).toBe('eval');
    expect(
      summarizeCspReport(report({ 'blocked-uri': 'data:image/png;base64,AAAA' }))?.blocked,
    ).toBe('data');
    expect(summarizeCspReport(report({ 'blocked-uri': '' }))?.blocked).toBe('unknown');
    expect(summarizeCspReport(report({ 'blocked-uri': 7 }))?.blocked).toBe('unknown');
  });

  it("reads an older browser's rule name", () => {
    expect(
      summarizeCspReport(
        report({ 'effective-directive': undefined, 'violated-directive': "img-src 'self' data:" }),
      )?.directive,
    ).toBe('img-src');
  });

  it('keeps the key of a personal address out of the line', () => {
    const summary = summarizeCspReport(
      report({
        'document-uri': 'https://app.example/pay/Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFi/sandbox',
        'source-file': 'https://app.example/i/Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFi',
      }),
    );
    expect(summary?.page).toBe('/pay/[token]/sandbox');
    expect(summary?.source).toBe('/i/[token]');
  });

  it('says which file the thing came from, with its site only when it is another one', () => {
    expect(
      summarizeCspReport(report({ 'source-file': 'https://app.example/_next/static/chunks/1.js' }))
        ?.source,
    ).toBe('/_next/static/chunks/1.js');
    expect(
      summarizeCspReport(report({ 'source-file': 'https://other.example/a.js?v=2' }))?.source,
    ).toBe('https://other.example/a.js');
  });

  it('says which site framed ours, for a frame report only', () => {
    const framed = report({
      'effective-directive': 'frame-ancestors',
      'blocked-uri': 'https://app.example/admin',
      referrer: 'https://crm.example/location/1/custom-menu-link/2',
    });
    expect(summarizeCspReport(framed)).toEqual({
      directive: 'frame-ancestors',
      blocked: 'https://app.example',
      page: '/admin/families',
      framedBy: 'https://crm.example',
    });
    expect(
      summarizeCspReport(report({ referrer: 'https://search.example/?q=x' })),
    ).not.toHaveProperty('framedBy');
  });

  it('drops what a browser add-on caused', () => {
    expect(summarizeCspReport(report({ 'blocked-uri': 'chrome-extension' }))).toBeNull();
    expect(
      summarizeCspReport(report({ 'source-file': 'moz-extension://1b2c/content.js' })),
    ).toBeNull();
    expect(summarizeCspReport(report({ 'blocked-uri': 'webkit-masked-url://hidden/' }))).toBeNull();
  });

  it('drops anything that is not a report', () => {
    for (const bad of [
      '',
      'not json',
      'null',
      '[]',
      '{"csp-report":"text"}',
      '{"other":{}}',
      report({ 'effective-directive': 'DROP TABLE x;' }),
      report({ 'effective-directive': undefined }),
      report({ pad: 'x'.repeat(CSP_REPORT_MAX_BYTES) }),
    ])
      expect(summarizeCspReport(bad), bad.slice(0, 40)).toBeNull();
  });

  it('gives an unreadable page address a fixed name and caps long paths', () => {
    expect(summarizeCspReport(report({ 'document-uri': 'about:blank' }))?.page).toBe('unknown');
    expect(
      summarizeCspReport(report({ 'document-uri': `https://app.example/${'a'.repeat(900)}` }))?.page
        .length,
    ).toBe(200);
  });
});
