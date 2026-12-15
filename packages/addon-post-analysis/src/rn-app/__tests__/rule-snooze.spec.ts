import { describe, expect, it } from 'vitest'
import { NcSnoozeSchema } from '@dominevo/types/client'
import { NcViewerRuleSchema, type NcSnooze } from '../nc-model.js'
import { buildRuleRows } from '../rules-table.js'
import {
  activeRuleSnoozeIds,
  isRuleSnoozable,
  RULE_SNOOZE_MINUTES,
  ruleSnoozeInput,
  ruleSnoozeState,
} from '../rule-snooze.js'

const NOW = 1_000_000

function snooze(id: string, over: Record<string, unknown> = {}): NcSnooze {
  return NcSnoozeSchema.parse({
    id,
    userId: 'u1',
    scope: 'rule',
    ruleId: 'r1',
    startedAt: NOW - 1000,
    expiresAt: NOW + 1000,
    global: false,
    summary: false,
    ...over,
  })
}

function rowOf(id: string, conditions: Record<string, unknown> = { devices: [1] }) {
  const rule = NcViewerRuleSchema.parse({
    id,
    name: id,
    enabled: true,
    delivery: 'immediate',
    conditions,
    targets: [{ targetId: 't1' }],
    createdBy: 'u1',
    createdAt: 1,
    updatedAt: 1,
    readOnly: false,
    ownerUserId: 'u1',
  })
  const row = buildRuleRows({ events: [rule], timelapse: [], summary: [] })[0]
  if (row === undefined) throw new Error('no row')
  return row
}

describe('per-rule snooze', () => {
  it('snoozes for thirty minutes, scoped to the rule', () => {
    expect(RULE_SNOOZE_MINUTES).toBe(30)
    expect(ruleSnoozeInput('r1').snooze).toEqual({
      scope: 'rule',
      ruleId: 'r1',
      durationMinutes: 30,
    })
  })

  it('counts only an open window of this rule', () => {
    const list = [
      snooze('a'),
      snooze('expired', { expiresAt: NOW - 1 }),
      snooze('other', { ruleId: 'r2' }),
      snooze('device', { scope: 'device', ruleId: undefined, deviceId: 3 }),
    ]
    expect(activeRuleSnoozeIds(list, 'r1', NOW)).toEqual(['a'])
  })

  it('reads an unanswered snooze list as unknown, never as not snoozed', () => {
    expect(ruleSnoozeState(rowOf('r1'), undefined, NOW)).toBe('unknown')
    expect(ruleSnoozeState(rowOf('r1'), [], NOW)).toBe('snoozable')
    expect(ruleSnoozeState(rowOf('r1'), [snooze('a')], NOW)).toBe('snoozed')
  })

  it('refuses a rule about the alarm panel', () => {
    const alarm = rowOf('al', { systemEvent: { kinds: ['alarm-triggered'] } })
    expect(isRuleSnoozable(alarm)).toBe(false)
    expect(ruleSnoozeState(alarm, [], NOW)).toBe('exempt')
  })
})
