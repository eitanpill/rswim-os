import { CSP_REPORT_MAX_BYTES, summarizeCspReport } from '@/lib/csp-report';

export const dynamic = 'force-dynamic';

/**
 * Browsers post here what the report-only content policy would have blocked (lib/security-headers.ts). Each report
 * becomes one short log line (lib/csp-report.ts); nothing is stored and the answer is always the same, so the
 * endpoint tells a caller nothing. It is outside the middleware: a report needs no session.
 */
export async function POST(request: Request) {
  const done = new Response(null, { status: 204 });
  if (Number(request.headers.get('content-length') ?? 0) > CSP_REPORT_MAX_BYTES) return done;
  const summary = summarizeCspReport(await request.text().catch(() => ''));
  if (summary) console.warn(`csp-report ${JSON.stringify(summary)}`);
  return done;
}
