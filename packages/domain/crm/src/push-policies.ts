/**
 * Lead stages written back to the business's GHL pipeline (feature A4b), the pure part: the owner's map of our five
 * lead stages to the stages of one GHL pipeline, where a lead's opportunity goes, when the office's own move wins over
 * a move GHL made in the same half hour. The sync run does the writing: only leads moved here since its last run.
 */
import { z } from 'zod';
import { LEAD_STAGES, type LeadStage } from '@rswim/contracts';
import type { GhlOpportunity, GhlSurvey } from '@rswim/integrations';
import { oppIsCustomer } from './smart-policies';

const MappedStage = z.object({ id: z.string().min(1), name: z.string() });

/** The owner's map: the pipeline, a GHL stage per lead stage (none = never moved there), and won on joining. */
export const GhlStageMap = z.object({
  pipelineId: z.string().min(1),
  pipeline: z.string(),
  stages: z.object({
    new: MappedStage.optional(),
    talking: MappedStage.optional(),
    trial_booked: MappedStage.optional(),
    joined: MappedStage.optional(),
    lost: MappedStage.optional(),
  }),
  wonOnJoin: z.boolean(),
});
export type GhlStageMap = z.infer<typeof GhlStageMap>;

/** The stored map, or null when there is none (or it no longer reads). */
export function parseStageMap(value: unknown): GhlStageMap | null {
  const parsed = GhlStageMap.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What the owner picked on the GHL page: a pipeline, and a GHL stage id (or nothing) per lead stage. */
export type StageMapChoice = { pipelineId: string; wonOnJoin: boolean } & Partial<
  Record<LeadStage, string>
>;

export type StageMapResult =
  | { ok: true; map: GhlStageMap }
  | { ok: false; error: 'noPipeline' | 'checkAgain' | 'unknownStage' | 'nothingMapped' };

/**
 * The map from the owner's choice, checked against the pipelines the last check found: the pipeline must be there with
 * its stage ids (a check before 22.12 has none: check again), and every stage picked must be one of its stages.
 */
export function stageMapFrom(
  pipelines: GhlSurvey['pipelines'],
  choice: StageMapChoice,
): StageMapResult {
  const pipe = (pipelines ?? []).find((p) => p.id === choice.pipelineId);
  if (!pipe) return { ok: false, error: 'noPipeline' };
  if (!pipe.stageIds) return { ok: false, error: 'checkAgain' };
  const ids = pipe.stageIds;
  const stages: GhlStageMap['stages'] = {};
  for (const stage of LEAD_STAGES) {
    const id = choice[stage];
    if (!id) continue;
    const at = ids.indexOf(id);
    if (at < 0) return { ok: false, error: 'unknownStage' };
    stages[stage] = { id, name: pipe.stages[at] ?? '' };
  }
  if (Object.keys(stages).length === 0) return { ok: false, error: 'nothingMapped' };
  return {
    ok: true,
    map: { pipelineId: pipe.id, pipeline: pipe.name, stages, wonOnJoin: choice.wonOnJoin },
  };
}

/** Whether a run writes stages to GHL: the owner allowed writing to GHL, runs the sync, mapped and turned it on. */
export function stagePushOn(conn: {
  writeBack: boolean;
  sync: boolean;
  stagePush: boolean;
  stageMap: GhlStageMap | null;
}): boolean {
  return conn.writeBack && conn.sync && conn.stagePush && conn.stageMap !== null;
}

/** Where a lead's opportunity should be, as the sync compares places ("pipeline / stage / status"). */
export function placeFor(
  map: GhlStageMap,
  stage: LeadStage,
): { stageId: string; status: 'open' | 'won' | 'lost'; place: string } | null {
  const st = map.stages[stage];
  if (!st) return null;
  const status = stage === 'lost' ? 'lost' : stage === 'joined' && map.wonOnJoin ? 'won' : 'open';
  return { stageId: st.id, status, place: `${map.pipeline} / ${st.name} / ${status}` };
}

/**
 * Where to move a lead's opportunity, or null to leave it: its stage is not mapped, it is already there (the place
 * last written or seen), or GHL counts the contact a customer and the lead has not joined (never pulled back).
 */
export function pushTarget(
  lead: { stage: LeadStage; ghlStage: string | null },
  map: GhlStageMap,
  opp: GhlOpportunity | null | undefined,
): { stageId: string; status: 'open' | 'won' | 'lost'; place: string } | null {
  const target = placeFor(map, lead.stage);
  if (!target || target.place === lead.ghlStage) return null;
  if (opp && oppIsCustomer(opp) && lead.stage !== 'joined') return null;
  return target;
}

/**
 * The office (or the bot) moved the lead here since the last run: its move goes to GHL, and a move GHL made in the
 * same window does not undo it.
 */
export function movedHereSince(stageChangedAt: Date | null, lastRunAt: Date | null): boolean {
  return stageChangedAt !== null && lastRunAt !== null && stageChangedAt > lastRunAt;
}

/** Each contact's opportunity in the mapped pipeline when it has one there, else its opportunity anywhere. */
export function opportunityIn(
  pipeline: string | null,
  opps: readonly GhlOpportunity[],
  anywhere: Map<string, GhlOpportunity>,
): (contactId: string) => GhlOpportunity | undefined {
  const there = new Map<string, GhlOpportunity>();
  if (pipeline !== null)
    for (const o of opps) if (o.pipeline === pipeline) there.set(o.contactId, o);
  return (contactId) => there.get(contactId) ?? anywhere.get(contactId);
}
