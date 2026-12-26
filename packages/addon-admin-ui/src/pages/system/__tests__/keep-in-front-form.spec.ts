/**
 * "Keep in front" (planning#1636) on the rules that have their own editor: a rule nobody touched is
 * saved without it, so it keeps following the default of its kind; a pick travels, "off" included.
 */
import type { NcRule } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  applyDeliveryChoice,
  buildRuleInput,
  emptyRuleForm,
  ruleToForm,
} from '../notification-rules.helpers'
import {
  buildSummaryCreateInput,
  buildSummaryPatch,
  isEditableSummaryRule,
  parseSummaryRules,
  summaryRuleToForm,
} from '../notification-summaries.helpers'
import {
  buildTimelapseCreateInput,
  buildTimelapsePatch,
  parseTimelapseRules,
  timelapseRuleToForm,
} from '../notification-timelapse.helpers'

function doorbell(overrides: Partial<NcRule> = {}): NcRule {
  return {
    id: 'r1',
    name: 'Doorbell',
    enabled: true,
    disabledTargetIds: [],
    delivery: 'device-event',
    conditions: { sensorKinds: ['doorbell'] },
    targets: [{ targetId: 't1' }],
    media: { image: 'clean' },
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
}

const SUMMARY = {
  id: 'sum_1',
  name: 'Overnight sweep',
  enabled: true,
  deviceIds: [101],
  window: { kind: 'motion', quietSeconds: 300, maxWindowSeconds: 3600 },
  maxTiles: 9,
  maxAiImages: 6,
  rank: 'importance',
  barrierSeconds: 120,
  targets: [{ targetId: 't1' }],
  deliverEmpty: false,
  priority: 3,
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 2,
  readOnly: false,
}

const TIMELAPSE = {
  id: 'tl_1',
  name: 'Garden timelapse',
  enabled: true,
  deviceIds: [101],
  schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 420 }] },
  cadenceSec: 30,
  framerate: 12,
  targets: [{ targetId: 't1' }],
  previewMode: 'image',
  priority: 2,
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 2,
}

describe('an event rule', () => {
  it('says nothing until somebody picks', () => {
    expect(buildRuleInput(ruleToForm(doorbell()))).not.toHaveProperty('keepInFrontMin')
    expect(buildRuleInput(emptyRuleForm('immediate'))).not.toHaveProperty('keepInFrontMin')
  })

  it.each([0, 1, 5] as const)('carries %i, stored or just picked', (keepInFrontMin) => {
    const picked = { ...ruleToForm(doorbell()), keepInFrontMin }
    expect(buildRuleInput(picked)).toMatchObject({ keepInFrontMin })
    const stored = ruleToForm(doorbell({ keepInFrontMin }))
    expect(buildRuleInput(applyDeliveryChoice(stored, 'immediate'))).toMatchObject({
      keepInFrontMin,
    })
  })
})

describe('a summary', () => {
  const read = (over: Record<string, unknown> = {}) => {
    const rule = parseSummaryRules({ rules: [{ ...SUMMARY, ...over }] })?.[0]
    if (rule === undefined || !isEditableSummaryRule(rule)) throw new Error('unreadable fixture')
    return rule
  }

  it('sends a pick only', () => {
    const form = summaryRuleToForm(read())
    expect(buildSummaryCreateInput(form)).not.toHaveProperty('keepInFrontMin')
    expect(buildSummaryPatch({ ...form, keepInFrontMin: 2 }, read())).toEqual({ keepInFrontMin: 2 })
  })

  it('leaves the stored one alone, and one it does not know too', () => {
    const stored = read({ keepInFrontMin: 5 })
    expect(summaryRuleToForm(stored).keepInFrontMin).toBe(5)
    expect(buildSummaryPatch(summaryRuleToForm(stored), stored)).toEqual({})
    const later = read({ keepInFrontMin: 10 })
    expect(buildSummaryPatch(summaryRuleToForm(later), later)).toEqual({})
  })
})

describe('a timelapse', () => {
  const read = (over: Record<string, unknown> = {}) => {
    const rule = parseTimelapseRules({ rules: [{ ...TIMELAPSE, ...over }] })?.[0]
    if (rule === undefined) throw new Error('unreadable fixture')
    return rule
  }

  it('sends a pick only', () => {
    const form = timelapseRuleToForm(read())
    expect(buildTimelapseCreateInput(form)).not.toHaveProperty('keepInFrontMin')
    expect(buildTimelapsePatch({ ...form, keepInFrontMin: 1 }, read())).toEqual({
      keepInFrontMin: 1,
    })
  })

  it('leaves the stored one alone', () => {
    const stored = read({ keepInFrontMin: 5 })
    expect(timelapseRuleToForm(stored).keepInFrontMin).toBe(5)
    expect(buildTimelapsePatch(timelapseRuleToForm(stored), stored)).toEqual({})
  })
})
