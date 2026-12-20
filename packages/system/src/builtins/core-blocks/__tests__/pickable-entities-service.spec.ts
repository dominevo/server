import type { ActionEntry, DeviceInfo, NotificationTargetsRead } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'

import { PickableEntitiesService, type PickableSources } from '../pickable-entities-service.js'
import { recordingLogger } from './fixtures.js'

function device(id: number, name: string): DeviceInfo {
  // The slim listing carries only these fields; the rest of the DeviceInfo is not read here.
  return Object.assign(Object.create(null), {
    id,
    name,
    addonId: 'prov',
    type: DeviceType.Sensor,
    location: id === 7 ? 'Hall' : null,
    areaId: id === 7 ? 'area-hall' : null,
  })
}

function action(id: string, source: 'internal' | 'addon'): ActionEntry {
  return Object.assign(Object.create(null), {
    id,
    name: `Action ${id}`,
    addonId: source === 'internal' ? 'core-blocks' : 'other',
    source,
    ...(source === 'internal' ? { steps: [{}, {}] } : {}),
  })
}

const TARGETS: NotificationTargetsRead = {
  targets: [
    {
      id: 'dominevo-app-7',
      name: 'Phone 7',
      kind: 'dominevo-app',
      addonId: 'pd',
      enabled: true,
    },
    {
      id: 'dominevo-app-99',
      name: 'Gone',
      kind: 'dominevo-app',
      addonId: 'pd',
      enabled: true,
    },
    {
      id: 'tg-1',
      name: 'Ntfy',
      kind: 'ntfy',
      addonId: 'notifiers',
      enabled: false,
    },
  ],
  unreadable: [],
}

function sources(over: Partial<PickableSources> = {}): PickableSources {
  return {
    devices: async () => [device(7, 'Phone'), device(8, 'Lamp')],
    actions: async () => [action('internal:1', 'internal'), action('other:2', 'addon')],
    targets: async () => TARGETS,
    ...over,
  }
}

function service(over: Partial<PickableSources> = {}): PickableEntitiesService {
  return new PickableEntitiesService(sources(over), recordingLogger().logger)
}

describe('PickableEntitiesService.list', () => {
  it('folds a phone app target into its device and drops it from the notifiers', async () => {
    const { entries, unreadable } = await service().list({})
    expect(unreadable).toEqual([])
    const phone = entries.find((e) => e.kind === 'device' && e.deviceId === 7)
    expect(phone).toMatchObject({
      appTargetId: 'dominevo-app-7',
      providerLabel: 'Hall',
      areaId: 'area-hall',
    })
    const lamp = entries.find((e) => e.kind === 'device' && e.deviceId === 8)
    expect(lamp).not.toHaveProperty('appTargetId')
    // A device in no area carries no `areaId` key (a picker reads absence as "no area").
    expect(lamp).not.toHaveProperty('areaId')
    const notifierIds = entries.flatMap((e) => (e.kind === 'notifier' ? [e.targetId] : []))
    // The phone of a device that exists shows once; an orphan app target and a plain notifier stay.
    expect(notifierIds).toEqual(['dominevo-app-99', 'tg-1'])
  })

  it('names a failed source in unreadable and still answers the others', async () => {
    for (const failing of ['devices', 'actions', 'targets'] as const) {
      const out = await service({
        [failing]: async () => {
          throw new Error('down')
        },
      }).list({})
      const expected = {
        devices: 'device',
        actions: 'action',
        targets: 'notifier',
      }[failing]
      expect(out.unreadable).toEqual([expected])
      expect(out.entries.length).toBeGreaterThan(0)
      expect(out.entries.some((e) => e.kind === expected)).toBe(false)
    }
  })

  it('reports a partially read notifier source as unreadable', async () => {
    const out = await service({
      targets: async () => ({
        ...TARGETS,
        unreadable: [{ addonId: 'x', error: 'boom' }],
      }),
    }).list({ kinds: ['notifier'] })
    expect(out.unreadable).toEqual(['notifier'])
    expect(out.entries.some((e) => e.kind === 'notifier')).toBe(true)
  })

  it('reads only the kinds asked for', async () => {
    let actionReads = 0
    let targetReads = 0
    const out = await service({
      actions: async () => {
        actionReads += 1
        return []
      },
      targets: async () => {
        targetReads += 1
        return TARGETS
      },
    }).list({ kinds: ['device'] })
    expect(out.entries.every((e) => e.kind === 'device')).toBe(true)
    expect(actionReads + targetReads).toBe(0)
    const actionsOnly = await service().list({ kinds: ['action'] })
    expect(actionsOnly.entries.map((e) => e.kind)).toEqual(['action', 'action'])
  })

  it('carries the step count of an internal action and 0 for an addon one', async () => {
    const out = await service().list({ kinds: ['action'] })
    expect(out.entries.map((e) => (e.kind === 'action' ? e.stepCount : null))).toEqual([2, 0])
  })

  it('does not report an unasked source as unreadable', async () => {
    const out = await service({
      targets: async () => {
        throw new Error('down')
      },
    }).list({ kinds: ['action'] })
    expect(out.unreadable).toEqual([])
  })

  it('reports the device source when it was read only for the phone fold and failed', async () => {
    const out = await service({
      devices: async () => {
        throw new Error('down')
      },
    }).list({ kinds: ['notifier'] })
    expect(out.unreadable).toEqual(['device'])
    // Nothing was folded, so the phone target stays a notifier rather than vanishing.
    expect(out.entries.map((e) => e.kind === 'notifier' && e.targetId)).toContain('dominevo-app-7')
  })
})
