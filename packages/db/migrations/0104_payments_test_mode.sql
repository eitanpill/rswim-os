CREATE TABLE "payment_webhook_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text NOT NULL,
	"event_id" text,
	"reference" uuid,
	"body" text NOT NULL,
	CONSTRAINT "payment_webhook_log_outcome_check" CHECK (outcome in ('paid', 'already', 'failed', 'mismatch', 'unknown', 'duplicate', 'rejected', 'bad_key', 'not_configured', 'error'))
);
--> statement-breakpoint
ALTER TABLE "checkouts" DROP CONSTRAINT "checkouts_purpose_check";--> statement-breakpoint
ALTER TABLE "payment_connections" ADD COLUMN "test_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_webhook_log" ADD CONSTRAINT "payment_webhook_log_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_webhook_log_org_received" ON "payment_webhook_log" USING btree ("organization_id","received_at");--> statement-breakpoint
ALTER TABLE "checkouts" ADD CONSTRAINT "checkouts_purpose_check" CHECK (purpose in ('household', 'mandate', 'dive_booking', 'dive_pass', 'lodging_stay', 'test'));--> statement-breakpoint
-- A business's processor in test mode, and the log of its processor's callbacks (docs/PAYMENTS.md).
-- The owner (and the office, which sees whether a processor is connected) may read whether it is in test mode.
grant select (test_mode) on payment_connections to authenticated;--> statement-breakpoint
-- The callback log is written by the intake (platform plumbing) and read by the business's owner only.
grant select on payment_webhook_log to authenticated;--> statement-breakpoint
alter table payment_webhook_log enable row level security;--> statement-breakpoint
create policy payment_webhook_log_owner on payment_webhook_log for select to authenticated
  using (organization_id = (select app.current_org()) and (select app.is_owner()));
