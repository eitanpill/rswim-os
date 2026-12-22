-- A family that may still pay by an old standing order at the processor that the school's list did not name: asked
-- for no money until the office checks it. Families of schools that already brought in such a list start as pending.
ALTER TABLE "households" ADD COLUMN "processor_check" text;--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_processor_check_check" CHECK ("households"."processor_check" is null or "households"."processor_check" in ('pending', 'checked'));--> statement-breakpoint
UPDATE "households" h SET "processor_check" = 'pending'
WHERE EXISTS (SELECT 1 FROM "standing_orders" i WHERE i."organization_id" = h."organization_id" AND i."provider" = 'imported')
  AND h."created_at" <= (SELECT max(i."created_at") FROM "standing_orders" i
                         WHERE i."organization_id" = h."organization_id" AND i."provider" = 'imported')
  AND NOT EXISTS (SELECT 1 FROM "standing_orders" o WHERE o."household_id" = h."id"
                  AND (o."provider" = 'imported' OR o."status" IN ('active', 'failing')));
