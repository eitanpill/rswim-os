import { NextResponse, type NextRequest } from 'next/server';
import { ingestGatewayWebhook } from '@rswim/domain-billing';
import { NOTIFY_QUERY_HEADER } from '@rswim/integrations';
import { acrossSchools } from '@/lib/db';
import { gatewayFactory, onModulePaid } from '@/lib/payments';

/**
 * POST /api/webhooks/pay/<connectionId>/<key>: a business's processor reports a checkout's result. The connection
 * names the business and the key (sent with each checkout's notify address) must be its own; its gateway verifies the
 * callback with that business's secrets (a forged one is refused), stores it once by the processor's event id and
 * applies it. Errors answer 500 so the processor retries; duplicates are 200.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ connectionId: string; key: string }> },
) {
  const { connectionId, key } = await params;
  const raw = await request.text();
  // A processor that cannot echo our reference in its body (Morning) gets it in the notify address's query.
  const headers = new Headers(request.headers);
  headers.set(NOTIFY_QUERY_HEADER, request.nextUrl.search.slice(0, 500));
  // The connection belongs to one business; its own database (when it has one) knows it.
  const result = await acrossSchools(
    (d) =>
      ingestGatewayWebhook(d, connectionId, key, raw, headers, {
        build: gatewayFactory,
        onModulePaid,
      }),
    (r) => r === 'unknown_connection',
  );
  if (result === 'unknown_connection' || result === 'bad_key')
    return new NextResponse('unknown', { status: 404 });
  if (result === 'not_configured') return new NextResponse('not configured', { status: 503 });
  if (result === 'rejected') return new NextResponse('bad signature', { status: 401 });
  return NextResponse.json({ result });
}
