/**
 * planning#1224 — a scheduled send may be VERBATIM: the rule's own title and
 * body go out as written, with no `{{summaryText}}` appended.
 */
import { NcRuleInputSchema, type NcRule } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { withSummaryBody } from '../state-summary-delivery.js'

function rule(verbatim: boolean | undefined, body: string | undefined): NcRule {
  return {
    ...NcRuleInputSchema.parse({
      name: 'Washer',
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: ['device-offline'] } },
      targets: [{ targetId: 't' }],
      systemEventDelivery: {
        mode: 'modes',
        onActivation: true,
        onDeactivation: false,
        onSchedule: {
          schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
          grouping: 'rule',
          ...(verbatim === undefined ? {} : { verbatim }),
        },
      },
      ...(body === undefined ? {} : { template: { body } }),
    }),
    id: 'r1',
    createdBy: 'admin',
    createdAt: 0,
    updatedAt: 0,
    enabled: true,
    disabledTargetIds: [],
  }
}

describe('withSummaryBody and onSchedule.verbatim', () => {
  it('without verbatim a body with no summary content gets the summary appended', () => {
    expect(withSummaryBody(rule(undefined, 'Still running'))?.template?.body).toBe(
      'Still running\n{{summaryText}}',
    )
    expect(withSummaryBody(rule(false, 'Still running'))?.template?.body).toBe(
      'Still running\n{{summaryText}}',
    )
  })

  it('verbatim leaves the rule exactly as written, blank body included', () => {
    expect(withSummaryBody(rule(true, 'Still running'))).toBeNull()
    expect(withSummaryBody(rule(true, undefined))).toBeNull()
    expect(withSummaryBody(rule(true, '  '))).toBeNull()
  })
})
