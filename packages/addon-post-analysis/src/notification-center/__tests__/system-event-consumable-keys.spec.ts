/**
 * WHICH consumable of a device a rule speaks about (planning#1135).
 *
 * One rule must be able to say "dog food finished, dog water finished, robot
 * water finished" without also hearing the robot's wear parts, and the general
 * device rule must be able to stop reporting exactly those items. The key rides
 * the episode subject (`consumable[@<threshold>]:<deviceId>:<key>`).
 */
import type { NcSystemEventCondition, NcSystemEventKind } from '@dominevo/types'
import { NcRuleInputSchema, NcRuleSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { legacyConsumableSubject } from '../alerts/consumable-subject.js'
import { evaluateRule, NC_SYSTEM_DEVICE_ID, type NcRuleSubject } from '../rule-engine.js'

type SystemEventFilters = Omit<NcSystemEventCondition, 'kinds'>

const KINDS: readonly NcSystemEventKind[] = ['device-consumable-low', 'device-consumable-normal']

function ruleWith(filters: SystemEventFilters) {
  const input = NcRuleInputSchema.parse({
    name: 'Consumabili',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: [...KINDS], ...filters } },
    targets: [{ targetId: 'zentik-1' }],
  })
  return NcRuleSchema.parse({
    ...input,
    id: 'r',
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 1,
  })
}

/** A band episode (`consumable@15:…`) or, with `legacy`, a provider-verdict one (`consumable:…`). */
function subjectOf(
  deviceId: number,
  key: string,
  kind: NcSystemEventKind = 'device-consumable-low',
  legacy = false,
): NcRuleSubject {
  return {
    kind: 'system-event',
    recordId: `event-${key}`,
    deviceId: NC_SYSTEM_DEVICE_ID,
    timestamp: 1_000,
    classNames: [],
    zones: [],
    systemEvent: {
      kind,
      subject: legacy
        ? legacyConsumableSubject(deviceId, key)
        : `consumable@15:${String(deviceId)}:${key}`,
      deviceId,
      data: {},
      ...(legacy ? {} : { consumableLowPercent: 15 }),
    },
  }
}

describe('consumableKeys — the include list', () => {
  const rule = ruleWith({
    consumableKeys: ['foodTank', 'water', 'cleanWater'],
  })

  it('keeps the selected keys, provider-verdict and band episodes alike', () => {
    expect(
      evaluateRule(rule, subjectOf(5063, 'foodTank', 'device-consumable-low', true)).matched,
    ).toBe(true)
    expect(
      evaluateRule(rule, subjectOf(5357, 'water', 'device-consumable-low', true)).matched,
    ).toBe(true)
    expect(
      evaluateRule(rule, subjectOf(4385, 'cleanWater', 'device-consumable-normal', true)).matched,
    ).toBe(true)
  })

  it('drops every other key and names the filter', () => {
    const verdict = evaluateRule(rule, subjectOf(4385, 'sensor'))
    expect(verdict.matched).toBe(false)
    expect(verdict.excludedBySystemEventFilter).toBe('consumableKeys')
    expect(
      evaluateRule(rule, subjectOf(5063, 'desiccant', 'device-consumable-low', true)).matched,
    ).toBe(false)
  })

  it('absent or empty = no filtering', () => {
    expect(evaluateRule(ruleWith({}), subjectOf(4385, 'sensor')).matched).toBe(true)
    expect(evaluateRule(ruleWith({ consumableKeys: [] }), subjectOf(4385, 'sensor')).matched).toBe(
      true,
    )
  })
})

describe('excludeConsumableKeys — the exclude list', () => {
  const rule = ruleWith({ excludeConsumableKeys: ['foodTank', 'water'] })

  it('drops only the excluded keys and names the filter', () => {
    const verdict = evaluateRule(rule, subjectOf(5063, 'foodTank', 'device-consumable-low', true))
    expect(verdict.matched).toBe(false)
    expect(verdict.excludedBySystemEventFilter).toBe('excludeConsumableKeys')
  })

  it('still reports the other consumables of the same device', () => {
    expect(
      evaluateRule(rule, subjectOf(5063, 'desiccant', 'device-consumable-low', true)).matched,
    ).toBe(true)
    expect(evaluateRule(rule, subjectOf(4385, 'sensor')).matched).toBe(true)
  })

  it('never fails closed on a subject whose key cannot be read', () => {
    const bare: NcRuleSubject = {
      ...subjectOf(1, 'x'),
      systemEvent: {
        kind: 'device-consumable-low',
        subject: 'system:x',
        data: {},
      },
    }
    expect(evaluateRule(rule, bare).matched).toBe(true)
  })

  it('include then exclude compose', () => {
    const both = ruleWith({
      consumableKeys: ['filter', 'water'],
      excludeConsumableKeys: ['water'],
    })
    expect(
      evaluateRule(both, subjectOf(5357, 'filter', 'device-consumable-low', true)).matched,
    ).toBe(true)
    expect(
      evaluateRule(both, subjectOf(5357, 'water', 'device-consumable-low', true)).matched,
    ).toBe(false)
  })
})
