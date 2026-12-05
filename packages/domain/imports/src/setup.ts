/**
 * The smart import's setup (stage 3), the part that touches the database: what the school has (places, levels, team,
 * groups) for `planSetup`, and opening the groups and places the owner approved, each on its own so one that the
 * schedule's rules refuse leaves the rest standing.
 */
import { IMPORT_GROUP_DEFAULTS } from '@rswim/contracts';
import { sql, type Tx } from '@rswim/db';
import type { ServiceContext } from '@rswim/domain-core';
import { archiveGroup, createGroup, TemplateInput } from '@rswim/domain-scheduling';
import {
  createPool,
  createVenue,
  PoolInput,
  saveWindow,
  VenueInput,
  WindowFormInput,
} from '@rswim/domain-venues';
import type { Issue } from './policies';
import type { PlannedGroup, SetupKnown } from './setup-policies';

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute<Record<string, unknown>>(q)).rows as T[];

/** What the school has, as the setup reads group names against it. */
export async function setupKnown(tx: Tx): Promise<SetupKnown> {
  const [venues, levels, staff, groups] = await Promise.all([
    rows<{ id: string; name: string }>(
      tx,
      sql`select id, name from venues where status <> 'closed' order by name`,
    ),
    rows<{ id: string; name: string; programId: string }>(
      tx,
      sql`select l.id, l.name_he as name, l.program_id "programId" from levels l
          join programs p on p.id = l.program_id where p.active order by l.ordinal`,
    ),
    rows<{ id: string; name: string }>(
      tx,
      sql`select id, first_name || ' ' || last_name as name from staff_members order by first_name`,
    ),
    rows<{ id: string; name: string; weekday: number; startsAt: string; venueId: string }>(
      tx,
      sql`select id, name, weekday, starts_at::text "startsAt", venue_id "venueId" from class_templates
          where status = 'active'`,
    ),
  ]);
  return { venues, levels, staff, groups };
}

const addMinutes = (time: string, min: number) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const total = Math.min(h * 60 + m + min, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

export interface OpenedSetup {
  /** `new:<key>` → the group opened for it. */
  ids: Map<string, string>;
  venues: string[];
  groups: string[];
  /** Groups the schedule's rules refused, with the reason. */
  failed: { group: PlannedGroup; error: string }[];
}

/**
 * Opens the approved groups: a new place gets one pool and opening hours for each of its groups; a place the school
 * has gets opening hours only when none covers the group's hour. The team was saved first, so an instructor named in
 * the text is assigned (as a shift change the instructor accepts, the schedule's usual rule).
 */
export async function openSetup(
  tx: Tx,
  ctx: ServiceContext,
  groups: readonly PlannedGroup[],
  known: SetupKnown,
  today: string,
): Promise<OpenedSetup> {
  const out: OpenedSetup = { ids: new Map(), venues: [], groups: [], failed: [] };
  const newVenues = new Map<string, string>();
  const [program] = await rows<{ id: string }>(
    tx,
    sql`select id from programs where active order by created_at limit 1`,
  );
  for (const g of groups) {
    if (g.groupId || g.off || g.missing.length) continue;
    try {
      const opened = await tx.transaction(async (sp) => {
        let venueId = g.venueId ?? newVenues.get(g.venueName as string) ?? null;
        let newVenue: string | null = null;
        if (!venueId) {
          venueId = await createVenue(
            sp,
            ctx,
            VenueInput.parse({ name: g.venueName, kind: 'other', status: 'active' }),
          );
          await createPool(
            sp,
            ctx,
            venueId,
            PoolInput.parse({
              name: g.venueName,
              indoor: true,
              laneCount: IMPORT_GROUP_DEFAULTS.poolLanes,
            }),
          );
          newVenue = venueId;
        }
        const [pool] = await rows<{ id: string; lanes: string[] }>(
          sp,
          sql`select p.id, array(select l.id::text from lanes l where l.pool_id = p.id order by l.ordinal) lanes
              from pools p where p.venue_id = ${venueId} order by p.name limit 1`,
        );
        if (!pool || pool.lanes.length === 0) throw new Error('imports.setup.noPool');
        const startsAt = g.startsAt as string;
        const endsAt = addMinutes(startsAt, g.durationMin);
        const [covered] = await rows<{ id: string }>(
          sp,
          sql`select id from venue_operating_windows where pool_id = ${pool.id} and weekday = ${g.weekday}
                and starts_at <= ${startsAt}::time and ends_at >= ${endsAt}::time
                and effective_from <= ${today}::date and (effective_to is null or effective_to >= ${today}::date)
              limit 1`,
        );
        if (!covered) {
          await saveWindow(
            sp,
            ctx,
            venueId,
            WindowFormInput.parse({
              poolId: pool.id,
              weekday: g.weekday,
              startsAt,
              endsAt,
              genderRestriction: 'mixed',
              effectiveFrom: today,
              laneIds: pool.lanes,
            }),
          );
        }
        const level = known.levels.find((l) => l.id === g.levelId);
        const programId = level?.programId ?? program?.id;
        if (!programId) throw new Error('imports.setup.noProgram');
        const id = await createGroup(
          sp,
          ctx,
          TemplateInput.parse({
            name: g.name,
            programId,
            venueId,
            poolId: pool.id,
            weekday: g.weekday,
            startsAt,
            durationMin: g.durationMin,
            laneIds: pool.lanes,
            levelMinId: g.levelId ?? '',
            levelMaxId: g.levelId ?? '',
            admittedGender: 'mixed',
            capacity: Math.max(IMPORT_GROUP_DEFAULTS.capacity, g.children),
            leadStaffId: g.staffId ?? '',
            effectiveFrom: today,
          }),
        );
        return { id, newVenue, venueId };
      });
      out.ids.set(`new:${g.key}`, opened.id);
      out.groups.push(opened.id);
      if (opened.newVenue) {
        out.venues.push(opened.newVenue);
        newVenues.set(g.venueName as string, opened.newVenue);
      }
    } catch (e) {
      const code =
        e instanceof Error && /^[a-z]+\.[\w.]+$/.test(e.message)
          ? e.message
          : 'imports.setup.refused';
      out.failed.push({ group: g, error: code });
    }
  }
  return out;
}

/** The setup's problems as the import reports them (row 0: about the files, not one row). */
export function setupIssues(failed: OpenedSetup['failed']): Issue[] {
  return failed.map((f) => ({
    row: 0,
    code: 'groupNotOpened',
    severity: 'warning',
    value: f.group.name,
  }));
}

/**
 * Takes back what the setup opened: a group nobody is enrolled in and that has had no lesson yet goes; one still in
 * use is archived when empty or kept; a new place goes once none of its groups is left.
 */
export async function removeSetup(
  tx: Tx,
  ctx: ServiceContext,
  created: { groups?: string[]; venues?: string[] },
): Promise<{ removed: number; kept: number }> {
  let removed = 0;
  let kept = 0;
  for (const id of created.groups ?? []) {
    const [use] = await rows<{ enrolled: number; past: number }>(
      tx,
      sql`select (select count(*)::int from enrollments where class_template_id = ${id}) enrolled,
                 (select count(*)::int from sessions where class_template_id = ${id}
                    and date < (now() at time zone 'Asia/Jerusalem')::date) past`,
    );
    if (!use || use.enrolled > 0) {
      kept++;
    } else if (use.past === 0) {
      await tx.execute(sql`delete from class_templates where id = ${id}`);
      removed++;
    } else {
      await archiveGroup(tx, ctx, id);
      removed++;
    }
  }
  for (const id of created.venues ?? []) {
    const [left] = await rows<{ n: number }>(
      tx,
      sql`select count(*)::int n from class_templates where venue_id = ${id}`,
    );
    if ((left?.n ?? 0) > 0) {
      kept++;
    } else {
      await tx.execute(sql`delete from venues where id = ${id}`);
      removed++;
    }
  }
  return { removed, kept };
}
