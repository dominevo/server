/**
 * family-write — the wire call a timelapse or digest save, switch or delete makes, as data.
 *
 * Both families ride ONE upsert action each (`nc.upsertTimelapseRule` / `nc.upsertSummaryRule`): a create
 * names no `ruleId`, an edit names it with a patch, and `clear` rides only when it names something (the
 * old wire shape is kept for a save that clears nothing). Kept pure so a spec can validate the exact
 * payload against the hub's own schemas.
 */
import type { NcActionInput } from '../nc-api.js'
import type { SummarySaveRequest } from './summary-source.js'
import type { TimelapseSaveRequest } from './timelapse-source.js'

export type FamilyKind = 'timelapse' | 'summary'

export interface FamilyCall {
  readonly action: string
  readonly input: NcActionInput
}

export const FAMILY_ACTIONS: Readonly<
  Record<FamilyKind, { readonly list: string; readonly upsert: string; readonly remove: string }>
> = {
  timelapse: {
    list: 'nc.listTimelapseRules',
    upsert: 'nc.upsertTimelapseRule',
    remove: 'nc.deleteTimelapseRule',
  },
  summary: {
    list: 'nc.listSummaryRules',
    upsert: 'nc.upsertSummaryRule',
    remove: 'nc.deleteSummaryRule',
  },
}

type SendingRequest =
  | Exclude<TimelapseSaveRequest, { mode: 'unchanged' }>
  | Exclude<SummarySaveRequest, { mode: 'unchanged' }>

/** The upsert call of a request that sends something. */
export function familyUpsertCall(family: FamilyKind, request: SendingRequest): FamilyCall {
  const action = FAMILY_ACTIONS[family].upsert
  if (request.mode === 'create') return { action, input: { rule: request.rule } }
  return {
    action,
    input: {
      ruleId: request.ruleId,
      patch: request.patch,
      ...(request.clear.length > 0 ? { clear: [...request.clear] } : {}),
    },
  }
}

/** The enabled switch: an upsert whose patch is the one field. */
export function familyEnabledCall(
  family: FamilyKind,
  ruleId: string,
  enabled: boolean,
): FamilyCall {
  return { action: FAMILY_ACTIONS[family].upsert, input: { ruleId, patch: { enabled } } }
}

export function familyDeleteCall(family: FamilyKind, ruleId: string): FamilyCall {
  return { action: FAMILY_ACTIONS[family].remove, input: { ruleId } }
}

/** Which sentence goes under a family card's name: has it ever produced anything. */
export function familyStatusKey(generatedAt: number | undefined): string {
  return generatedAt === undefined || generatedAt === 0 ? 'v2.nc.family.never' : 'v2.nc.family.last'
}
