import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defineAddonEvents,
  emitAddonEvent,
  EventCategory,
  type IEventBus,
  type IScopedLogger,
  type SystemEvent,
} from '@dominevo/types'
import { guardAddonEvents } from '../addon-event-gate.js'

const events = defineAddonEvents({
  'cooling-off': {
    label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
    group: 'addons',
    payload: z.object({ reason: z.string(), seconds: z.number().optional() }),
  },
  chatter: {
    label: { key: 'addon:events.chatter', en: 'Chatter' },
    group: 'addons',
    noise: true,
    payload: z.object({ n: z.number() }),
  },
})
const stranger = defineAddonEvents({
  other: {
    label: { key: 'addon:events.other', en: 'Other' },
    group: 'addons',
    payload: z.object({}),
  },
})

/** An emit that bypasses the typed helper, as an addon with an untyped payload would. */
function emitRaw(bus: IEventBus, kind: string, payload: Record<string, unknown>): void {
  bus.emit({
    id: kind,
    timestamp: new Date(),
    source: { type: 'addon', id: '' },
    category: EventCategory.AddonEvent,
    data: { kind, payload, label: { key: 'x', en: 'x' }, noise: false },
  })
}

function harness() {
  const emitted: SystemEvent[] = []
  const warnings: string[] = []
  const bus: IEventBus = {
    emit: (event: SystemEvent) => {
      emitted.push(event)
    },
    subscribe: () => () => undefined,
    getRecent: () => [],
  }
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message) => {
      warnings.push(message)
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  const guarded = guardAddonEvents(bus, {
    addonId: 'matter-broker',
    kinds: Object.values(events),
    logger,
  })
  return { emitted, warnings, guarded }
}

describe('emitting an addon-declared event kind', () => {
  it('a declared kind is emitted as addon.event, source stamped by the kernel, label and noise snapshotted', () => {
    const { emitted, guarded } = harness()
    emitAddonEvent(guarded, events['cooling-off'], { reason: 'overheated' })
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.category).toBe(EventCategory.AddonEvent)
    expect(emitted[0]?.source).toMatchObject({
      type: 'addon',
      id: 'matter-broker',
      addonId: 'matter-broker',
    })
    expect(emitted[0]?.data).toEqual({
      kind: 'cooling-off',
      payload: { reason: 'overheated' },
      label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
      noise: false,
    })
  })

  it('refuses a kind the addon did not declare, and says why once', () => {
    const { emitted, warnings, guarded } = harness()
    emitAddonEvent(guarded, stranger.other, {})
    emitAddonEvent(guarded, stranger.other, {})
    expect(emitted).toHaveLength(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('other')
    expect(warnings[0]).toContain('not declared')
  })

  it('refuses a payload that does not match the declared schema, and says why once per kind', () => {
    const { emitted, warnings, guarded } = harness()
    emitRaw(guarded, 'cooling-off', { reason: 42 })
    emitRaw(guarded, 'cooling-off', { reason: 43 })
    expect(emitted).toHaveLength(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('cooling-off')
    expect(warnings[0]).toContain('payload')
  })

  it('does not touch any other category', () => {
    const { emitted, guarded } = harness()
    guarded.emit({
      id: '1',
      timestamp: new Date(),
      source: { type: 'addon', id: 'matter-broker' },
      category: EventCategory.AddonError,
      data: {},
    })
    expect(emitted).toHaveLength(1)
  })
})
