-- A school may pay the platform by hand (bank transfer, Bit, cheque) while the platform has no processor of its own:
-- the option `manual_billing` on org_subscriptions.extras. Its invoices are issued but never charged or declined.
ALTER TABLE "org_subscriptions" DROP CONSTRAINT "org_subscriptions_extras_check";--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD CONSTRAINT "org_subscriptions_extras_check" CHECK (extras <@ array['ghl_bridge', 'manual_billing']::text[]);--> statement-breakpoint
-- A platform admin marks a month paid outside the app (platform.updateSchool 'markPaid'); the worker still settles the rest.
create policy platform_invoices_platform on platform_invoices for update to authenticated
  using ((select app.is_platform_admin())) with check ((select app.is_platform_admin()));
