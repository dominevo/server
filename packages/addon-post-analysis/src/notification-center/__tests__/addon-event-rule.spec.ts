/**
 * An addon-declared event (planning#855) reaching a notification rule.
 *
 * Pinned here: the intake turns `addon.event` into the `addon-event` system kind
 * ONLY for a kind the registry declares now; a rule that names the qualified id
 * matches it and no other; the payload is frozen into `{{payload_<key>}}`; the
 * wiring subscribes to the category; an undeclared kind is discarded WITH a
 * reason, never silently.
 */
import {
  createEvent,
  EventCategory,
  NcRuleInputSchema,
  NcRuleSchema,
  systemEventFamilyProblems,
  type AddonEventKind,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NC_SYSTEM_EVENT_CATEGORIES } from '../../pipeline-analytics/runtime/wire-subscriptions.js'
import type { NcDeviceLookup } from '../device-directory.js'
import { discardedSystemEvent, incomingFromSystemEvent } from '../event-intake.js'
import { renderTemplate } from '../render-template.js'
import { evaluateRule } from '../rule-engine.js'

const NO_DEVICES: NcDeviceLookup = () => undefined

const COOLING_OFF: AddonEventKind = {
  kind: 'cooling-off',
  label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
  group: 'addons',
  noise: false,
  payload: {
    type: 'object',
    properties: { reason: { type: 'string' }, seconds: { type: 'number' } },
  },
}
const declared = (id: string): AddonEventKind | undefined =>
  id === 'matter-broker/cooling-off' ? COOLING_OFF : undefined

function busEvent(kind: string, payload: Record<string, string | number | boolean>) {
  return createEvent(
    EventCategory.AddonEvent,
    { type: 'addon', id: 'matter-broker', addonId: 'matter-broker' },
    { kind, payload, label: COOLING_OFF.label, noise: false },
  )
}

function ruleFor(addonEventKinds: string[]) {
  const input = NcRuleInputSchema.parse({
    name: 'addon event rule',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['addon-event'], addonEventKinds } },
    targets: [{ targetId: 'target-1' }],
  })
  return NcRuleSchema.parse({
    ...input,
    id: 'rule-1',
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 1,
  })
}

describe('an addon-declared event as a notification', () => {
  const event = busEvent('cooling-off', { reason: 'overheated', seconds: 90 })

  it('becomes an addon-event system event naming the qualified kind, the label and the frozen payload', () => {
    const incoming = incomingFromSystemEvent(event, NO_DEVICES, declared)
    expect(incoming?.subject.systemEvent).toMatchObject({
      kind: 'addon-event',
      subject: 'addon-event:matter-broker/cooling-off',
      addonEventKind: 'matter-broker/cooling-off',
      textParams: {
        eventLabel: 'Cooling off',
        addonId: 'matter-broker',
        payload_reason: 'overheated',
        payload_seconds: '90',
      },
    })
  })

  it('matches the rule that names its qualified id, and not a rule that names another', () => {
    const subject = incomingFromSystemEvent(event, NO_DEVICES, declared)?.subject
    if (subject === undefined) throw new Error('no subject')
    expect(evaluateRule(ruleFor(['matter-broker/cooling-off']), subject).matched).toBe(true)
    expect(evaluateRule(ruleFor(['matter-broker/other']), subject).matched).toBe(false)
  })

  it('renders {{payload_reason}} from the frozen payload', () => {
    const params = incomingFromSystemEvent(event, NO_DEVICES, declared)?.subject.systemEvent
      ?.textParams
    expect(renderTemplate('{{eventLabel}}: {{payload_reason}}', { ...params })).toBe(
      'Cooling off: overheated',
    )
  })

  it('is DISCARDED, with the reason, when the kind is not declared now', () => {
    const gone = busEvent('retired-kind', { reason: 'x' })
    expect(incomingFromSystemEvent(gone, NO_DEVICES, declared)).toBeNull()
    expect(discardedSystemEvent(gone, undefined, declared)).toMatchObject({
      category: 'addon.event',
      reason: 'addon event kind not declared',
      // The log line spreads only `meta`, so the reason must ride there (D391).
      meta: { kind: 'matter-broker/retired-kind', reason: 'addon-kind-not-declared' },
    })
    // And with no registry answer at all (a hub that has not listed yet) nothing is invented.
    expect(incomingFromSystemEvent(event, NO_DEVICES)).toBeNull()
  })

  it('is a category the Notification Center subscribes to, and a rule must name a kind to be accepted', () => {
    expect(NC_SYSTEM_EVENT_CATEGORIES).toContain(EventCategory.AddonEvent)
    const condition = { kinds: ['addon-event' as const] }
    expect(systemEventFamilyProblems(condition)).toContainEqual({
      code: 'addon-event-kinds-missing',
    })
    expect(
      systemEventFamilyProblems({ ...condition, addonEventKinds: ['matter-broker/cooling-off'] }),
    ).toEqual([])
  })
})
