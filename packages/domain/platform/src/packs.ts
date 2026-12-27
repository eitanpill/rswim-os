/**
 * Packs a school buys on their own, paid at once by card (Pit 2026-12-26): more questions for the owner's assistant
 * (`plans.copilot_pack_*`) or more AI actions for the month (`plans.ai_pack_*`). The owner presses "buy", the
 * database fills a pending pack from the plan (migration 0126), she pays on the platform's payment page, and only the
 * processor's verified callback marks it paid; from then it adds to this month's limits (`copilotAllowance`,
 * `aiAllowance`). The worker issues the receipt.
 */
import { PRODUCT } from '@rswim/contracts';
import { and, eq, schema, sql, type Tx } from '@rswim/db';
import { DomainError, type ServiceContext } from '@rswim/domain-core';
import type { InvoicingProvider, PurchaseEvent } from '@rswim/integrations';
import { mayBuyPack, packPaymentOutcome, type PackDecision, type PackKind } from './policies';
import { mySubscription } from './services';

const THIS_PERIOD = sql`(date_trunc('month', now() at time zone 'Asia/Jerusalem'))::date`;

/** Whether the signed-in owner may buy a pack of this kind now, and what it gives. */
export async function packOffer(tx: Tx, kind: PackKind): Promise<PackDecision> {
  const s = await mySubscription(tx);
  const r = await tx.execute<{ owner: boolean; bought: number }>(
    sql`select app.is_owner() owner,
               (select count(*)::int from copilot_packs
                 where kind = ${kind} and period = ${THIS_PERIOD}
                   and (status = 'paid' or (status = 'pending' and created_at > now() - interval '1 hour'))) bought`,
  );
  const row = r.rows[0];
  const plan = s?.plan;
  const amount = kind === 'questions' ? plan?.copilotPackQuestions : plan?.aiPackActions;
  const price = kind === 'questions' ? plan?.copilotPackPriceAgorot : plan?.aiPackPriceAgorot;
  const max = kind === 'questions' ? plan?.copilotPackMax : plan?.aiPackMax;
  return mayBuyPack({
    pack: amount && price ? { amount, priceAgorot: price, max: max ?? 1 } : null,
    owner: !!row?.owner,
    status: (s?.sub.status ?? null) as never,
    // A school on its own database is refused by the database itself (app.copilot_pack_fill), which can see it.
    ownDatabase: false,
    boughtThisMonth: Number(row?.bought ?? 0),
  });
}

export interface StartedPack {
  id: string;
  kind: PackKind;
  amount: number;
  priceAgorot: number;
}

/** The owner starts buying a pack: it waits, unpaid, for the payment page (the database fills it from the plan). */
export async function startPack(tx: Tx, ctx: ServiceContext, kind: PackKind): Promise<StartedPack> {
  const offer = await packOffer(tx, kind);
  if (!offer.buy) throw new DomainError(`platform.errors.pack.${offer.reason}`);
  if (!ctx.userId) throw new DomainError('platform.errors.pack.owner');
  // The trigger fills the period, the amounts and the price; these are placeholders it replaces.
  const [pack] = await tx
    .insert(schema.copilotPacks)
    .values({
      organizationId: ctx.orgId,
      kind,
      period: '2000-01-01',
      ...(kind === 'questions' ? { questions: offer.amount } : { actions: offer.amount }),
      priceAgorot: offer.priceAgorot,
      boughtBy: ctx.userId,
    })
    .returning();
  if (!pack) throw new DomainError('platform.errors.pack.closed');
  return {
    id: pack.id,
    kind,
    amount: (kind === 'questions' ? pack.questions : pack.actions) ?? 0,
    priceAgorot: pack.priceAgorot,
  };
}

/** The payment page the owner is sent to, kept on her pending pack. */
export async function notePackPage(tx: Tx, packId: string, externalId: string) {
  await tx
    .update(schema.copilotPacks)
    .set({ externalId })
    .where(and(eq(schema.copilotPacks.id, packId), eq(schema.copilotPacks.status, 'pending')));
}

/** One of the school's packs (the owner's and admins' read). */
export async function packById(tx: Tx, packId: string) {
  const [p] = await tx.select().from(schema.copilotPacks).where(eq(schema.copilotPacks.id, packId));
  return p ?? null;
}

/**
 * The processor's verified callback (owner connection, it names no school): the pack it names is paid when exactly
 * its price was charged, else it stays unpaid. A redelivery changes nothing. Returns what happened.
 */
export async function settlePack(tx: Tx, event: PurchaseEvent) {
  const [pack] = await tx
    .select()
    .from(schema.copilotPacks)
    .where(eq(schema.copilotPacks.id, event.reference))
    .for('update');
  if (!pack) return 'unknown' as const;
  const outcome = packPaymentOutcome(pack, {
    paid: event.type === 'purchase.paid',
    amountAgorot: event.amountAgorot,
  });
  if (outcome === 'done') return outcome;
  if (outcome === 'paid') {
    await tx
      .update(schema.copilotPacks)
      .set({
        status: 'paid',
        paidAt: new Date(),
        paidAgorot: event.amountAgorot,
        paymentId: event.externalPaymentId ?? null,
        // The terminal issued the tax document itself: none of ours follows.
        ...(event.document
          ? { documentNumber: event.document.number, documentUrl: event.document.pdfUrl }
          : {}),
        // A pack counts for the month it was paid in.
        period: sql`${THIS_PERIOD}`,
      })
      .where(eq(schema.copilotPacks.id, pack.id));
  } else {
    await tx
      .update(schema.copilotPacks)
      .set({
        status: 'failed',
        paymentId: event.externalPaymentId ?? null,
        failure:
          outcome === 'mismatch'
            ? `amount ${event.amountAgorot}`
            : (event.failureReason ?? 'declined'),
      })
      .where(eq(schema.copilotPacks.id, pack.id));
  }
  return outcome;
}

/** Worker, daily: the school's paid packs still without their receipt. */
export async function packsWithoutDocument(tx: Tx): Promise<string[]> {
  return (
    await tx
      .select({ id: schema.copilotPacks.id })
      .from(schema.copilotPacks)
      .where(
        and(
          eq(schema.copilotPacks.status, 'paid'),
          sql`${schema.copilotPacks.documentNumber} is null`,
        ),
      )
  ).map((r) => r.id);
}

/** The receipt's line for a pack (the document is in Hebrew, like the plan's own line). */
const PACK_LINE: Record<PackKind, (n: number) => string> = {
  questions: (n) => `${n} שאלות נוספות לעוזר החכם`,
  actions: (n) => `${n} פעולות AI נוספות`,
};

/**
 * Worker: the tax invoice-receipt for a paid pack, made out to the school's billing details. Idempotent by the pack;
 * without an invoicing provider it waits for a later run.
 */
export async function issuePackDocument(
  tx: Tx,
  ctx: ServiceContext,
  packId: string,
  invoicing: InvoicingProvider | null,
): Promise<string | null> {
  if (!invoicing) return null;
  const pack = await packById(tx, packId);
  if (!pack || pack.status !== 'paid') return null;
  if (pack.documentNumber) return pack.documentNumber;
  const s = await mySubscription(tx);
  const [org] = (
    await tx.execute<{ name: string }>(sql`select name from organizations where id = ${ctx.orgId}`)
  ).rows;
  const kind = pack.kind as PackKind;
  const doc = await invoicing.issueInvoiceReceipt(
    { organizationId: ctx.orgId, idempotencyKey: `platform-pack-doc:${pack.id}` },
    {
      client: {
        name: s?.sub.billingName ?? org?.name ?? PRODUCT.name,
        ...(s?.sub.billingTaxId ? { nationalId: s.sub.billingTaxId } : {}),
        ...(s?.sub.billingEmail ? { email: s.sub.billingEmail } : {}),
      },
      lines: [
        {
          description: `${PRODUCT.name}: ${PACK_LINE[kind]((kind === 'questions' ? pack.questions : pack.actions) ?? 0)}`,
          amount: pack.priceAgorot as never,
          quantity: 1,
        },
      ],
      paymentMethod: 'credit_card',
      ...(pack.paymentId ? { paymentReference: pack.paymentId } : {}),
    },
  );
  await tx
    .update(schema.copilotPacks)
    .set({ documentNumber: doc.number, documentUrl: doc.pdfUrl })
    .where(eq(schema.copilotPacks.id, pack.id));
  return doc.number;
}
