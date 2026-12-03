-- Fix plan, item 4. A school on its free trial gets a smaller AI allowance for the month: a new sign-up cannot run up
-- the platform's Claude bill before it ever pays. null keeps the plan's monthly allowance.
alter table plans add column ai_trial_actions integer;--> statement-breakpoint
alter table plans add constraint plans_ai_trial_actions_check check (ai_trial_actions >= 0);--> statement-breakpoint
update plans set ai_trial_actions = 100 where code in ('starter', 'growth', 'pro') and ai_trial_actions is null;
