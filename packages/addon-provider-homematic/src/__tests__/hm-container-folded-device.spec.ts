/**
 * planning#1445: the container once folded into its only actuator. It is built from the STORED
 * fold and the persisted actuator facts, and serves the actuator's caps on the actuator's channel
 * while keeping the container's own functions.
 */
import {
  type ContainerFoldRecord,
  DeviceFeature,
  DeviceType,
  type IDeviceRuntimeState,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmActuatorFactsOf } from '../devices/hm-container-fold.js'
import { deriveHmEntitySpecs } from '../devices/hm-entity-spec.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  FOLD_KINDS,
  type FoldKind,
  INTEGRATION_ID,
  type KindFixture,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  valueEvent,
} from './hm-container-fold-harness.js'

const ACTUATOR_KEY = `act-${ACTUATOR_CHANNEL}`
const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' as const }

afterEach(() => {
  homematicFacades.set(INTEGRATION_ID, null)
})

function foldRecord(fixture: KindFixture): ContainerFoldRecord {
  return { type: fixture.deviceType, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 }
}

function foldedConfig(fixture: KindFixture): Record<string, unknown> {
  return {
    ...BASE,
    actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
  }
}

interface KindProbe {
  /** Call one command of the actuator cap; the facade must see it on the actuator channel. */
  readonly command: (provider: unknown) => Promise<unknown>
  readonly expectedCall: string
  /** A live event, and what the slice must read after it. */
  readonly event: { parameter: string; value: string | number | boolean }
  readonly read: (slice: unknown) => unknown
  readonly seeded: unknown
  readonly decoded: unknown
}

function sliceOf(state: IDeviceRuntimeState, cap: string): unknown {
  return state.getCapState(cap)
}

function field(slice: unknown, key: string): unknown {
  return typeof slice === 'object' && slice !== null ? Reflect.get(slice, key) : undefined
}

function call(provider: unknown, method: string, input?: unknown): Promise<unknown> {
  const fn =
    typeof provider === 'object' && provider !== null ? Reflect.get(provider, method) : null
  if (typeof fn !== 'function') throw new Error(`the cap provider has no ${method}`)
  return Promise.resolve(Reflect.apply(fn, provider, input === undefined ? [] : [input]))
}

const PROBES: Record<FoldKind, KindProbe> = {
  switch: {
    command: (provider) => call(provider, 'setState', { on: true }),
    expectedCall: 'switchTurnOn',
    event: { parameter: 'STATE', value: false },
    read: (slice) => field(slice, 'on'),
    seeded: true,
    decoded: false,
  },
  cover: {
    command: (provider) => call(provider, 'open'),
    expectedCall: 'coverOpen',
    event: { parameter: 'LEVEL', value: 0.25 },
    read: (slice) => field(slice, 'position'),
    seeded: 50,
    decoded: 25,
  },
  light: {
    command: (provider) => call(provider, 'setState', { on: true }),
    expectedCall: 'switchTurnOn',
    event: { parameter: 'STATE', value: false },
    read: (slice) => field(slice, 'on'),
    seeded: true,
    decoded: false,
  },
  lock: {
    command: (provider) => call(provider, 'lock'),
    expectedCall: 'lockLock',
    event: { parameter: 'LOCK_STATE', value: 'UNLOCKED' },
    read: (slice) => field(slice, 'state'),
    seeded: 'locked',
    decoded: 'unlocked',
  },
  climate: {
    command: (provider) => call(provider, 'setTarget', { target: 21 }),
    expectedCall: 'climateSetTemperature',
    event: { parameter: 'SET_POINT_TEMPERATURE', value: 22 },
    read: (slice) => field(slice, 'target'),
    seeded: 19,
    decoded: 22,
  },
}

describe('a Homematic container folded into its only actuator', () => {
  for (const kind of FOLD_KINDS) {
    describe(kind, () => {
      const fixture = kindFixture(kind)
      const probe = PROBES[kind]

      function build() {
        const handle = makeFacade(fixture.device, fixture.entities)
        homematicFacades.set(INTEGRATION_ID, handle.facade)
        const harness = makeDeviceCtx({
          type: fixture.deviceType,
          config: foldedConfig(fixture),
          fold: foldRecord(fixture),
        })
        return { device: new HmContainerDevice(harness.ctx), harness, handle }
      }

      it('is built with the type it folded into and registers the actuator cap', () => {
        const { device, harness } = build()
        expect(device.type).toBe(fixture.deviceType)
        expect(harness.providers.has(fixture.capName)).toBe(true)
      })

      it('keeps the container own functions (re-sync)', () => {
        const { device } = build()
        expect(device.features).toContain(DeviceFeature.Resyncable)
      })

      it('routes the command to the ACTUATOR channel of the device', async () => {
        const { harness, handle } = build()
        await probe.command(harness.providers.get(fixture.capName))
        expect(handle.calls).toEqual([[probe.expectedCall, ADDRESS, ACTUATOR_CHANNEL]])
      })

      it('seeds the cap from the cached datapoints', () => {
        const { harness } = build()
        expect(probe.read(sliceOf(harness.runtime(), fixture.capName))).toBe(probe.seeded)
      })

      it('decodes a live value into the cap', () => {
        const { harness, handle } = build()
        handle.emit(valueEvent(ACTUATOR_CHANNEL, probe.event.parameter, probe.event.value))
        expect(probe.read(sliceOf(harness.runtime(), fixture.capName))).toBe(probe.decoded)
      })

      it('is no container: it offers no child for the absorbed actuator', () => {
        const { device } = build()
        expect(device.getAccessoryChildren().map((spec) => spec.stableIdSuffix)).not.toContain(
          ACTUATOR_KEY,
        )
      })
    })
  }

  it('a folded cover is stoppable', () => {
    const fixture = kindFixture('cover')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Cover,
      config: foldedConfig(fixture),
      fold: foldRecord(fixture),
    })
    expect(new HmContainerDevice(ctx).features).toContain(DeviceFeature.CoverStoppable)
  })

  it('keeps the buttons as a child of the folded device', () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Switch,
      config: foldedConfig(fixture),
      fold: foldRecord(fixture),
    })
    const keys = new HmContainerDevice(ctx).getAccessoryChildren().map((s) => s.stableIdSuffix)
    expect(keys).toContain('events')
  })
})

describe('the absorbed actuator is gone', () => {
  it('is offline, registers no actuator cap and says so, tagged with the device', () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      // A fold was applied, but the persisted facts hold no actuator under the stored key.
      config: { ...BASE, actuators: [] },
      fold: foldRecord(fixture),
    })
    const device = new HmContainerDevice(harness.ctx)
    expect(device.online).toBe(false)
    expect(harness.providers.has('switch')).toBe(false)
    expect(harness.warnings).toHaveLength(1)
    expect(harness.warnings[0]?.extras).toMatchObject({ tags: { deviceId: 7 } })
    // The integration-wide online sweep does not revive it.
    device.markOnline(true)
    expect(device.online).toBe(false)
  })
})
