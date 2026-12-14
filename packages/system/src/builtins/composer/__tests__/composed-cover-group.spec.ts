/**
 * A cover group publishes the `cover` cap a single cover publishes, so an
 * exporter and the UI read its position through the same cap. The plan carries
 * the cap, the device registers it ONCE (the constructor and the shared-caps
 * sync must not both do it), and its slice takes what the composition writes:
 * the mean of the members' positions only while every member reports one.
 */
import {
  type CompositionFieldsFeature,
  type DeviceContext,
  type IDeviceRuntimeState,
  CompositionSchema,
  compileHelper,
  coverCapability,
  DeviceType,
  groupActiveCapability,
  groupStatusCapability,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ComposedDevice } from '../composed-device.js'
import { planNew } from '../composer-plan.js'
import { LOOKUP_CAP } from './fixtures.js'

function memberOf(n: number) {
  return {
    source: { addonId: 'provider-homematic', stableId: `shutter-${n}` },
    cap: 'cover',
    fieldPath: 'state',
  }
}

function groupBlock() {
  const compiled = compileHelper({
    kind: 'group',
    templateId: 'cover',
    aggregate: 'any',
    active: 'at-least-one',
    members: [memberOf(1), memberOf(2)],
  })
  if (!compiled.ok) throw new Error('did not compile')
  return {
    id: 'veranda',
    name: 'Tapparelle veranda',
    enabled: true,
    updatedAt: 1,
    composition: CompositionSchema.parse(compiled.composition),
  }
}

function harness() {
  const registrations: string[] = []
  let runtime: IDeviceRuntimeState | null = null
  // The kernel's DeviceContext is far wider than the composer reads: the one documented spec boundary.
  const ctx = {
    id: 7,
    stableId: 'composed:7',
    parentDeviceId: null,
    deviceMeta: {
      id: 7,
      stableId: 'composed:7',
      addonId: 'composer',
      type: DeviceType.Cover,
      name: 'Tapparelle veranda',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: {},
    initialRuntimeState: {},
    eventBus: {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }) => {
      registrations.push(cap.name)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    unregisterNativeCap: () => {},
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child() {
        return this
      },
      withTags() {
        return this
      },
    },
    api: {},
  } as unknown as DeviceContext
  const device = new ComposedDevice(ctx, DeviceType.Cover, [
    groupActiveCapability,
    groupStatusCapability,
    coverCapability,
  ])
  return { device, registrations }
}

describe('a cover group serves the cover cap of a single cover', () => {
  it('plans the cover cap with the aggregate position, and the plan is clean', () => {
    const block = groupBlock()
    if (block.composition.target.kind !== 'new') throw new Error('new target expected')
    const planned = planNew(block, block.composition.target, LOOKUP_CAP, new Set())
    expect(planned.problems).toEqual([])
    const position = planned.fields.find((f) => f.cap === 'cover' && f.path === 'position')
    expect(position?.source.kind).toBe('aggregate')
    const feature = block.composition.features.find(
      (f): f is CompositionFieldsFeature => f.kind === 'fields' && f.cap === 'cover',
    )
    expect(feature).toBeDefined()
  })

  it('registers the cover cap once, even after the shared-caps sync', () => {
    const { device, registrations } = harness()
    device.syncShared(['cover'], [])
    expect(registrations.filter((name) => name === 'cover')).toHaveLength(1)
  })

  it('takes the position the composition writes, and null for an unknown one', () => {
    const { device } = harness()
    const slice = {
      state: 'open',
      position: 50,
      tiltPosition: null,
      lastChangedAt: 1,
    }
    expect(device.seed('cover', slice)).toEqual({ ok: true })
    expect(device.patch('cover', { position: null })).toEqual({ ok: true })
  })
})
