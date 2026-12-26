import { NextResponse, type NextRequest } from 'next/server';
import { ingestPurchase } from '@rswim/domain-platform/card-intake';
import { db } from '@/lib/db';
import { cardVault } from '@/lib/platform-card';

/**
 * POST /api/webhooks/platform-purchase: the platform's processor reports a pack paid (or refused) on its payment page.
 * The vault verifies it (Cardcom: asked again from our own terminal; the demo: signed), the pack it names is marked
 * paid only for exactly its price, and a redelivery changes nothing. Errors answer 500 so the processor retries.
 */
export async function POST(request: NextRequest) {
  const vault = cardVault();
  if (!vault) return new NextResponse('not configured', { status: 503 });
  const event = await vault.readPurchaseWebhook(await request.text(), request.headers);
  if (!event) return new NextResponse('not verified', { status: 401 });
  await ingestPurchase(db(), event);
  return NextResponse.json({ ok: true });
}
