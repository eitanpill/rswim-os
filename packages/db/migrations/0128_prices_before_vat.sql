-- Plan prices are before VAT (Pit 2026-12-29: "בוא נעשה שזה יהיה לפני מע״מ"): a school pays its plan's price plus
-- VAT, and the amount charged includes it, so the processor's own tax invoice splits it right. The rate is the plan's
-- configuration (hundredths of a percent, 1800 = 18%), not a literal in code. A school that signed up when the price
-- included VAT keeps it: the option `vat_included` on its subscription, which a platform admin turns on or off.
ALTER TABLE "plans" ADD COLUMN "vat_basis_points" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_vat_check" CHECK (vat_basis_points between 0 and 10000);--> statement-breakpoint
ALTER TABLE "platform_invoices" ADD COLUMN "vat_agorot" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_vat_check" CHECK (vat_agorot >= 0 and vat_agorot <= amount_agorot);--> statement-breakpoint
ALTER TABLE "org_subscriptions" DROP CONSTRAINT "org_subscriptions_extras_check";--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD CONSTRAINT "org_subscriptions_extras_check" CHECK (extras <@ array['ghl_bridge', 'manual_billing', 'vat_included']::text[]);--> statement-breakpoint
-- Israel's VAT since 2025-01-01: 18%.
UPDATE "plans" SET "vat_basis_points" = 1800;--> statement-breakpoint
-- The schools already open signed up at a price that included VAT: they keep it until the platform tells them
-- otherwise (the terms promise 30 days' notice before a price change).
UPDATE "org_subscriptions" SET "extras" = array_append("extras", 'vat_included') WHERE NOT ('vat_included' = ANY ("extras"));
