/**
 * rule-history-api — the two admin reads behind a rule's "last run" and its delivery history, on the
 * `notificationRules` cap (both `auth: 'admin'`). They are asked ONLY once the hub has confirmed an admin: a
 * non-admin's FORBIDDEN would otherwise land as a failure on every row. A failed or unanswered read is an
 * ERROR, never an empty answer (D315).
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useNcRead, type NcData } from './nc-api.js'
import {
  parseRuleHistory,
  parseRuleLastRuns,
  RULE_HISTORY_LIMIT,
  type RuleHistoryPage,
} from './form/rule-history-reads.js'
import type { RuleLastRunsRead } from './form/rule-last-run.js'

/** Every rule's last run, ONE answer for the whole list; `hidden` for a viewer who is not a confirmed admin. */
export function useRuleLastRuns(admin: boolean): RuleLastRunsRead & { readonly reload: () => void } {
  const client = useCapClient()
  const read = useNcRead(admin ? 'rules:last-runs' : null, async () =>
    parseRuleLastRuns(await client.query('notificationRules', 'getRuleLastRuns', {})),
  )
  if (!admin) return { state: 'hidden', reload: read.reload }
  if (read.data !== undefined) return { state: 'answered', data: read.data, reload: read.reload }
  return { state: read.error !== null ? 'failed' : 'pending', reload: read.reload }
}

/** One rule's deliveries, newest first; not asked until `admin` is true. */
export function useRuleHistory(ruleId: string, admin: boolean): NcData<RuleHistoryPage> {
  const client = useCapClient()
  return useNcRead(admin ? `rules:history:${ruleId}` : null, async () => {
    const page = parseRuleHistory(
      await client.query('notificationRules', 'getHistory', { filter: { ruleId, limit: RULE_HISTORY_LIMIT } }),
    )
    if (page.dropped > 0) {
      console.warn(`[nc] rule history dropped ${page.dropped} row(s) this build cannot read (rule ${ruleId})`)
    }
    return page
  })
}
