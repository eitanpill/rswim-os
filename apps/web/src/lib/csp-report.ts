import { scrubSecrets } from './scrub-url';

/**
 * What a browser's report about the content policy says (lib/security-headers.ts), cut down to what is safe and
 * useful in a log line: which rule, what kind of thing or which site was involved, and on which page. Query strings,
 * keys from addresses and anything from the page's content are left out. Anyone can post here, so every field is
 * rebuilt from the report rather than copied.
 */
export type CspReportSummary = {
  directive: string;
  blocked: string;
  page: string;
  /** The file the blocked thing came from, when the browser names one. */
  source?: string;
  /** For a frame report: the site that showed ours inside it. */
  framedBy?: string;
};

/** A real report is about 1 KB; anything much larger is not one. */
export const CSP_REPORT_MAX_BYTES = 16 * 1024;

const MAX_TEXT = 200;
const DIRECTIVE = /^[a-z][a-z-]{2,40}$/;
const SCHEME = /^[a-z][a-z0-9+.-]{0,30}/;
// What a browser add-on puts on the page is not ours to fix, and it is most of what browsers report.
const ADD_ON = /^(?:(?:chrome|moz|safari|safari-web|ms-browser)-extension|webkit-masked-url)\b/;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function parse(address: string): URL | null {
  try {
    const url = new URL(address);
    return /^(?:https?|wss?):$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/** A site as `https://host`, or the kind of thing it was (`inline`, `eval`, `data`, `blob`). */
function siteOrKind(value: string): string {
  return parse(value)?.origin ?? SCHEME.exec(value.toLowerCase())?.[0] ?? 'unknown';
}

const pathOf = (url: URL): string => scrubSecrets(url.pathname).slice(0, MAX_TEXT);

export function summarizeCspReport(body: string): CspReportSummary | null {
  if (body.length > CSP_REPORT_MAX_BYTES) return null;
  let report: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(body);
    const inner = (parsed as { 'csp-report'?: unknown } | null)?.['csp-report'];
    if (!inner || typeof inner !== 'object') return null;
    report = inner as Record<string, unknown>;
  } catch {
    return null;
  }

  // Older browsers send only `violated-directive`, with the rule's sources after its name.
  const directive = (
    text(report['effective-directive']) || text(report['violated-directive'])
  ).split(' ')[0];
  if (!directive || !DIRECTIVE.test(directive)) return null;

  const blockedRaw = text(report['blocked-uri']);
  const sourceRaw = text(report['source-file']);
  if (ADD_ON.test(blockedRaw.toLowerCase()) || ADD_ON.test(sourceRaw.toLowerCase())) return null;

  const page = parse(text(report['document-uri']));
  const source = parse(sourceRaw);
  const framedBy = directive === 'frame-ancestors' ? parse(text(report.referrer)) : null;
  return {
    directive,
    blocked: siteOrKind(blockedRaw),
    page: page ? pathOf(page) : 'unknown',
    ...(source
      ? { source: (source.origin === page?.origin ? '' : source.origin) + pathOf(source) }
      : {}),
    ...(framedBy ? { framedBy: framedBy.origin } : {}),
  };
}
