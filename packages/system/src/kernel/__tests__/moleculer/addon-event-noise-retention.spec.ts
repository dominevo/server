/**
 * An addon event declared `noise` never enters the retained ring (planning#855);
 * a quiet one does. Disarm: drop `isNoisyAddonEvent` from `deliverShared`.
 */
import { describe, expect, it } from 'vitest'
import { EventCategory, type SystemEvent } from '@dominevo/types'
import { createSharedBusState, deliverShared } from '../../moleculer/event-bus-core.js'

function addonEvent(kind: string, noise: boolean): SystemEvent {
  return {
    id: kind,
    timestamp: new Date(),
    source: { type: 'addon', id: 'matter-broker', addonId: 'matter-broker' },
    category: EventCategory.AddonEvent,
    data: { kind, payload: {}, label: { key: 'k', en: kind }, noise },
  }
}

describe('addon events and the retained ring', () => {
  it('retains a quiet kind and skips a kind declared noise', () => {
    const state = createSharedBusState(true)
    deliverShared(state, addonEvent('cooling-off', false))
    deliverShared(state, addonEvent('chatter', true))
    expect(state.recent.map((e) => e.id)).toEqual(['cooling-off'])
  })
})
