-- Support access (platform console → "enter the school"): a platform admin works inside a school as its owner. Each
-- visit is a row here, in the platform's own database: who, which school, when, and what membership to put back
-- when the visit ends. Only the web server's own connection writes it; signed-in users never read it directly.
CREATE TABLE "platform_support_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"prior_role" text,
	"prior_status" text,
	"added_membership" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_support_sessions" ADD CONSTRAINT "platform_support_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_support_sessions_user" ON "platform_support_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "platform_support_sessions_org" ON "platform_support_sessions" USING btree ("organization_id","started_at");--> statement-breakpoint
ALTER TABLE "platform_support_sessions"
  ADD CONSTRAINT "platform_support_sessions_user_fk" FOREIGN KEY ("user_id") REFERENCES auth.users (id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "platform_support_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "platform_support_sessions" FROM anon, authenticated, rswim_system;--> statement-breakpoint
-- At most one open visit per admin and school.
CREATE UNIQUE INDEX "platform_support_sessions_open" ON "platform_support_sessions" ("user_id", "organization_id") WHERE "ended_at" IS NULL;
