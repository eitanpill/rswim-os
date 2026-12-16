import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { ingestPlatformPart, orgOfPhoneNumber, splitByNumber } from '@rswim/domain-comms';
import { verifyMetaSignature } from '@rswim/integrations';
import { acrossSchools } from '@/lib/db';
import { metaPlatformApp } from '@/lib/meta-signup';
import { nudgeWorker } from '@/lib/worker-nudge';

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * GET /api/webhooks/whatsapp: Meta's subscription check for the platform's own Meta app (the one webhook of every
 * number connected with the one button). The challenge goes back only with the platform's verify token.
 */
export async function GET(request: NextRequest) {
  const app = metaPlatformApp();
  const q = request.nextUrl.searchParams;
  const token = q.get('hub.verify_token');
  const challenge = q.get('hub.challenge');
  if (!app?.verifyToken || q.get('hub.mode') !== 'subscribe' || !token || !challenge)
    return new NextResponse('forbidden', { status: 403 });
  if (!same(token, app.verifyToken)) return new NextResponse('forbidden', { status: 403 });
  return new NextResponse(challenge, { status: 200, headers: { 'content-type': 'text/plain' } });
}

/**
 * POST /api/webhooks/whatsapp: messages and receipts of every number on the platform's Meta app, signed with the
 * platform's app secret. Each number's part goes to the school whose connected number it is; a number nobody has
 * connected is skipped (Meta must not retry it). Errors answer 500 so Meta retries.
 */
export async function POST(request: NextRequest) {
  const app = metaPlatformApp();
  if (!app) return new NextResponse('not configured', { status: 503 });
  const raw = await request.text();
  if (!verifyMetaSignature(raw, request.headers.get('x-hub-signature-256'), app.appSecret))
    return new NextResponse('bad signature', { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse('bad body', { status: 400 });
  }
  const results: Record<string, unknown> = {};
  for (const [phoneNumberId, part] of splitByNumber(body)) {
    results[phoneNumberId] = await acrossSchools(
      async (d) => {
        const orgId = await orgOfPhoneNumber(d, phoneNumberId);
        return orgId ? ingestPlatformPart(d, orgId, phoneNumberId, part) : 'unknown_number';
      },
      (r) => r === 'unknown_number',
    );
  }
  nudgeWorker();
  return NextResponse.json({ results });
}
