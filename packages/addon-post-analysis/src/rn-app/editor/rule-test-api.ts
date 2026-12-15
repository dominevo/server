/**
 * rule-test-api — the two ways an ADMIN tests a rule from the app.
 *
 *  - Test now fires a SAVED rule for real (`nc.testRule`): the notification is delivered, marked [TEST].
 *  - Dry run evaluates the CURRENT draft against the last hour of persisted records through the cap
 *    (`notificationRules.testRule`). It sends nothing; it is a call only to carry the whole rule object.
 *
 * Both are admin-only on the hub — hiding them from anyone else is convenience, the hub is the gate. Neither
 * touches a rule, so neither reloads anything.
 */
import { useCallback, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { callNcAction } from '../nc-api.js'
import {
  NC_DRY_RUN_LOOKBACK_MINUTES,
  NcDryRunResultSchema,
  NcRuleTestResultSchema,
  type NcDryRunRecord,
  type NcRuleInput,
  type NcRuleTestResult,
} from '../form/nc-wire.js'
import { withoutActions, type RuleTestRun } from '../form/rule-test-result.js'

export interface RuleTestState<I, K, O> {
  readonly run: RuleTestRun<K, O> | undefined
  readonly pending: boolean
  readonly error: unknown
  readonly start: (input: I) => Promise<void>
}

/** One test call as state: the latest result bound to `keyOf(input)`, a pending flag, and the failure. */
function useRuleTestCall<I, K, O>(
  call: (input: I) => Promise<O>,
  keyOf: (input: I) => K,
): RuleTestState<I, K, O> {
  const [run, setRun] = useState<RuleTestRun<K, O> | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const flight = useRef(0)
  const start = useCallback(
    async (input: I): Promise<void> => {
      const mine = ++flight.current
      setPending(true)
      setError(null)
      try {
        const output = await call(input)
        if (flight.current === mine) setRun({ input: keyOf(input), output })
      } catch (failure) {
        if (flight.current === mine) {
          setRun(undefined)
          setError(failure)
        }
      } finally {
        if (flight.current === mine) setPending(false)
      }
    },
    [call, keyOf],
  )
  return { run, pending, error, start }
}

/** Fire a saved rule for real; the result is bound to the rule it fired. */
const RULE_ID_KEY = (ruleId: string): string => ruleId

export function useTestRuleNow(): RuleTestState<string, string, NcRuleTestResult> {
  const client = useCapClient()
  const call = useCallback(
    (ruleId: string) => callNcAction(client, 'nc.testRule', { ruleId }, NcRuleTestResultSchema),
    [client],
  )
  return useRuleTestCall(call, RULE_ID_KEY)
}

/** Dry-run a draft; the input is the form (the key a result is bound to) and the rule it converts to. */
export interface DryRunInput<F> {
  readonly form: F
  readonly rule: NcRuleInput
}

export function useDryRunRule<F>(): RuleTestState<DryRunInput<F>, F, readonly NcDryRunRecord[]> {
  const client = useCapClient()
  const call = useCallback(
    async ({ rule }: DryRunInput<F>): Promise<readonly NcDryRunRecord[]> => {
      const raw: unknown = await client.mutate('notificationRules', 'testRule', {
        rule: withoutActions(rule),
        lookbackMinutes: NC_DRY_RUN_LOOKBACK_MINUTES,
      })
      return NcDryRunResultSchema.parse(raw).results
    },
    [client],
  )
  const keyOf = useCallback((input: DryRunInput<F>): F => input.form, [])
  return useRuleTestCall(call, keyOf)
}
