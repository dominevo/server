/**
 * The READ projection of a stored rule whose `device-command` filter names one of the two retired
 * "Run for" actions (D1315): no command is announced under those ids any more, so the rule would
 * match nothing. Each is read as BOTH commands a timed run is announced under now. Like
 * `withCurrentCommandOutcomes`, in RAM only: the first explicit save writes the current ids.
 */
import { currentRunCommandIds, type NcRule } from '@dominevo/types'

export function withCurrentCommandActions(rule: NcRule): NcRule {
  const systemEvent = rule.conditions.systemEvent
  const stored = systemEvent?.commandActions
  if (systemEvent === undefined || stored === undefined) return rule
  const commandActions = currentRunCommandIds(stored)
  if (commandActions === stored) return rule
  return {
    ...rule,
    conditions: {
      ...rule.conditions,
      systemEvent: { ...systemEvent, commandActions: [...commandActions] },
    },
  }
}
