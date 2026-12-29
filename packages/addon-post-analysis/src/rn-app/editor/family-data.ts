/**
 * family-data — the timelapse and digest reads and writes, over the same custom actions the viewer calls
 * (`nc.listTimelapseRules`, `nc.upsertSummaryRule`, …). Every answer is parsed by the shared / mirrored
 * schema, a list per item so one rule this build cannot decode never costs the screen.
 *
 * A write is `useFamilyWrites().save`: it sends exactly the request the pure source built, then checks the
 * answer against what was asked (a hub older than `clear` answers success with the field still set).
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { callNcAction, useNcRead, type NcData } from '../nc-api.js'
import {
  assertClearsLanded,
  assertTimelapseOpensOnLanded,
  NcRuleEnableNotAppliedError,
} from '../form/nc-errors.js'
import {
  NcListSummaryRulesResultSchema,
  NcListTimelapseRulesResultSchema,
  NcSummaryRuleResultSchema,
  NcSuccessResultSchema,
  NcTimelapseRuleResultSchema,
  type NcListSummaryRulesResult,
  type NcViewerTimelapseRule,
} from '../form/nc-wire.js'
import {
  FAMILY_ACTIONS,
  familyDeleteCall,
  familyEnabledCall,
  familyUpsertCall,
  type FamilyKind,
} from '../form/family-write.js'
import type { SummarySaveRequest } from '../form/summary-source.js'
import type { TimelapseSaveRequest } from '../form/timelapse-source.js'

const NO_INPUT = {}

/** The caller's timelapse rules plus the shared ones, each stamped `readOnly` by the hub. */
export function useNcTimelapseRules(): NcData<readonly NcViewerTimelapseRule[]> {
  const client = useCapClient()
  return useNcRead(
    'family:timelapse',
    async () =>
      (
        await callNcAction(
          client,
          FAMILY_ACTIONS.timelapse.list,
          NO_INPUT,
          NcListTimelapseRulesResultSchema,
        )
      ).rules,
  )
}

/** The digest rules plus the capability probe `canAuthor` (absent on a hub that refuses the write). */
export function useNcSummaryRules(): NcData<NcListSummaryRulesResult> {
  const client = useCapClient()
  return useNcRead('family:summary', () =>
    callNcAction(client, FAMILY_ACTIONS.summary.list, NO_INPUT, NcListSummaryRulesResultSchema),
  )
}

export type SendingTimelapseRequest = Exclude<TimelapseSaveRequest, { mode: 'unchanged' }>
export type SendingSummaryRequest = Exclude<SummarySaveRequest, { mode: 'unchanged' }>

export interface FamilyWrites {
  readonly saveTimelapse: (request: SendingTimelapseRequest) => Promise<void>
  readonly saveSummary: (request: SendingSummaryRequest) => Promise<void>
  /** The enable switch; throws when the hub did not apply it, so the switch goes back to what the hub holds. */
  readonly setEnabled: (family: FamilyKind, ruleId: string, enabled: boolean) => Promise<void>
  readonly remove: (family: FamilyKind, ruleId: string) => Promise<void>
}

export function useFamilyWrites(): FamilyWrites {
  const client = useCapClient()
  return useMemo(
    (): FamilyWrites => ({
      saveTimelapse: async (request) => {
        const call = familyUpsertCall('timelapse', request)
        const { rule } = await callNcAction(
          client,
          call.action,
          call.input,
          NcTimelapseRuleResultSchema,
        )
        if (request.mode === 'update') assertClearsLanded(rule, request.clear)
        assertTimelapseOpensOnLanded(request.mode === 'update' ? request.patch : request.rule, rule)
      },
      saveSummary: async (request) => {
        const call = familyUpsertCall('summary', request)
        const { rule } = await callNcAction(
          client,
          call.action,
          call.input,
          NcSummaryRuleResultSchema,
        )
        if (request.mode === 'update') assertClearsLanded(rule, request.clear)
      },
      setEnabled: async (family, ruleId, enabled) => {
        const call = familyEnabledCall(family, ruleId, enabled)
        const schema =
          family === 'timelapse' ? NcTimelapseRuleResultSchema : NcSummaryRuleResultSchema
        const { rule } = await callNcAction(client, call.action, call.input, schema)
        if (rule.enabled !== enabled) throw new NcRuleEnableNotAppliedError(ruleId, enabled)
      },
      remove: async (family, ruleId) => {
        const call = familyDeleteCall(family, ruleId)
        await callNcAction(client, call.action, call.input, NcSuccessResultSchema)
      },
    }),
    [client],
  )
}
