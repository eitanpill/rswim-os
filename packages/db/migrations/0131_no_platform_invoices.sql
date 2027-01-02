-- A school whose payment the platform arranges itself (Pit 2027-01-02: "אני מול רעות. כשהיא תצטרך לשלם אני אדאג
-- לזה"): the option `no_invoices` on its subscription opens no monthly or trial-end invoice for it.
ALTER TABLE "org_subscriptions" DROP CONSTRAINT "org_subscriptions_extras_check";--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD CONSTRAINT "org_subscriptions_extras_check" CHECK (extras <@ array['ghl_bridge', 'manual_billing', 'vat_included', 'no_invoices']::text[]);
