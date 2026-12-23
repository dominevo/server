/** planning#1499: the `debugTools` flag is frozen on the row with the other per-target settings. */
import type { NcRuleTarget } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { targetDelivery } from '../target-settings.js'

const RULE = { id: 'r', name: 'Gate', priority: 3 }
const TARGET: NcRuleTarget = { targetId: 'phone' }

describe('targetDelivery freezes debugTools', () => {
  it('carries the flag on the row settings, next to the picture choice', () => {
    const delivery = targetDelivery(
      { ...RULE, targetOverrides: { phone: { debugTools: true, attachment: 'gif' } } },
      TARGET,
    )
    expect(delivery.settings).toEqual({ attachment: 'gif', debugTools: true })
  })

  it('a flag alone is a setting', () => {
    const delivery = targetDelivery(
      { ...RULE, targetOverrides: { phone: { debugTools: true } } },
      TARGET,
    )
    expect(delivery.settings).toEqual({ debugTools: true })
  })

  it('an explicit false and an absent flag freeze nothing', () => {
    expect(
      targetDelivery({ ...RULE, targetOverrides: { phone: { debugTools: false } } }, TARGET)
        .settings,
    ).toBeUndefined()
    expect(targetDelivery(RULE, TARGET).settings).toBeUndefined()
  })

  it('a group is flagged by its own target id, not by a member id', () => {
    const rule = { ...RULE, targetOverrides: { member: { debugTools: true } } }
    expect(targetDelivery(rule, { targetId: 'group' }).settings).toBeUndefined()
    expect(targetDelivery(rule, { targetId: 'member' }).settings).toEqual({ debugTools: true })
  })
})
