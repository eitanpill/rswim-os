-- Fix plan, stage 6: an approval number ("כן 12") names exactly one action in a school. Any duplicates left from
-- before get the next free numbers (the later one moves), then the database holds the rule.
with dup as (
  select id, row_number() over (partition by organization_id, ref order by created_at, id) as n,
         organization_id
    from copilot_actions
), moved as (
  select d.id, (select max(ref) from copilot_actions c where c.organization_id = d.organization_id)
                 + row_number() over (partition by d.organization_id order by d.id) as new_ref
    from dup d where d.n > 1
)
update copilot_actions c set ref = m.new_ref from moved m where c.id = m.id;
--> statement-breakpoint
drop index if exists copilot_actions_ref;
--> statement-breakpoint
create unique index copilot_actions_ref on copilot_actions (organization_id, ref);
--> statement-breakpoint
-- A WhatsApp message in the inbox is written only by the intake (the school's worker role), never by a signed-in user:
-- the brain trusts who sent it ("כן 12" from the owner's number).
revoke insert on inbound_messages from authenticated;
