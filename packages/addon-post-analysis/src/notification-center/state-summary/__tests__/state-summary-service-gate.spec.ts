/** The `serviceValue` gate of a summary is judged once for the whole of it (planning#1662). */
import {
  type NcRuleInput,
  NcRuleInputSchema,
  type NcServiceGateReading,
  type NcServiceValueCondition,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { NcServiceGateLookup } from '../../rule-engine.js'
import type { NcStateItem, NcStateSources } from '../state-model.js'
import { collectStateSummary, isEmptyStateSummary } from '../state-summary.js'

const GATE: NcServiceValueCondition = {
  ref: { service: 'tides', item: 'harbour', value: 'level' },
  operator: 'gt',
  value: 2,
  whenUnknown: 'notify',
}

const item = (nodeId: string): NcStateItem => ({
  section: 'nodes',
  subject: { kind: 'node-offline', subject: `node:${nodeId}`, nodeId, data: {} },
  params: {},
})
const sources = {
  read: vi.fn<NcStateSources['read']>(() => ({
    answered: true,
    items: [item('one'), item('two'), item('three')],
  })),
}

function rule(over: Partial<NcRuleInput> = {}): NcRuleInput {
  return NcRuleInputSchema.parse({
    name: 'Nodes',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['node-offline'] }, serviceValue: GATE },
    targets: [{ targetId: 't' }],
    ...over,
  })
}

const collect = (over: Partial<NcRuleInput>, services?: NcServiceGateLookup) =>
  collectStateSummary({
    rule: rule(over),
    sources,
    nowMs: 0,
    isMuted: () => false,
    ...(services === undefined ? {} : { services }),
  })
const answering = (reading: NcServiceGateReading) => vi.fn<NcServiceGateLookup>(() => reading)
const YES: NcServiceGateReading = { verdict: true, whenUnknown: 'notify', passes: true }
const NO: NcServiceGateReading = { verdict: false, whenUnknown: 'notify', passes: false }

describe('collectStateSummary with a service value', () => {
  it.each([undefined, 'anna'])('asks once for all its items, as its owner (%s)', (ownerUserId) => {
    const services = answering(YES)
    const summary = collect({ ownerUserId }, services)
    expect(summary.itemCount).toBe(3)
    expect(summary.serviceValue).toEqual(YES)
    expect(services.mock.calls).toEqual([[GATE, ownerUserId]])
  })

  it('held by the value: no section at all, and no state is read', () => {
    sources.read.mockClear()
    const summary = collect({}, answering(NO))
    expect(summary).toMatchObject({ sections: [], itemCount: 0, dropped: {}, serviceValue: NO })
    expect(isEmptyStateSummary(summary)).toBe(true)
    expect(sources.read).not.toHaveBeenCalled()
  })

  it('nobody to ask: the value is not known, and the choice of the rule decides', () => {
    expect(collect({}).itemCount).toBe(3)
    const conditions: NcRuleInput['conditions'] = {
      ...rule().conditions,
      serviceValue: { ...GATE, whenUnknown: 'skip' },
    }
    expect(collect({ conditions })).toMatchObject({
      sections: [],
      itemCount: 0,
      serviceValue: { verdict: null, passes: false },
    })
  })

  it('a rule without the condition asks nothing', () => {
    const services = answering(NO)
    const summary = collect({ conditions: { systemEvent: { kinds: ['node-offline'] } } }, services)
    expect(summary.itemCount).toBe(3)
    expect(summary).not.toHaveProperty('serviceValue')
    expect(services).not.toHaveBeenCalled()
  })
})
