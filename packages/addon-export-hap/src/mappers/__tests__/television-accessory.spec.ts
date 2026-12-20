/**
 * The HomeKit Television of a media player (planning#1315).
 *
 * The fakes carry only what the builder reads and cross the type boundary
 * through `boundaryFake`.
 */
import type { AddonContext, DeviceProxy, LogExtras, LogTags } from '@dominevo/types'
import { Categories, Characteristic, decode, Perms, Service } from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { boundaryFake } from '../../__tests__/boundary-fake.js'
import { createHapDecodeMemos } from '../builders/stream-hwaccel-memo.js'
import type { TelevisionSettings } from '../builders/television/television-inputs.js'
import { accessoryUuidFor, pickMapperKind } from '../index.js'
import { buildTelevisionAccessory } from '../television-accessory.js'
import type { CameraMapperOptions } from '../types.js'

const DEVICE_ID = 77

interface Line {
  readonly level: string
  readonly msg: string
  readonly tags: LogTags
  readonly meta: LogExtras['meta']
}

function logger(sink: Line[], tags: LogTags = {}) {
  const at =
    (level: string) =>
    (msg: string, extras?: LogExtras): void => {
      sink.push({ level, msg, tags: { ...tags, ...(extras?.tags ?? {}) }, meta: extras?.meta })
    }
  const self = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => self,
    withTags: (more: LogTags) => logger(sink, { ...tags, ...more }),
  }
  return self
}

interface World {
  readonly features?: readonly string[]
  readonly keys?: readonly string[]
  readonly status?: Record<string, unknown>
  readonly refuseKeys?: boolean
}

function inputsOf(...names: string[]): { name: string; kind: 'input' }[] {
  return names.map((name) => ({ name, kind: 'input' }))
}

function statusOf(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    state: 'on',
    stateSource: 'reported',
    assumedFields: [],
    keys: [],
    volumeLevel: null,
    isMuted: null,
    source: '',
    availableSources: [],
    sources: [],
    currentMedia: null,
    position: null,
    duration: null,
    shuffle: null,
    repeat: null,
    positionUpdatedAt: null,
    lastChangedAt: 1,
    ...patch,
  }
}

function setup(world: World = {}) {
  const lines: Line[] = []
  const calls: { method: string; args: unknown }[] = []
  const saved: TelevisionSettings[] = []
  const rebuilds: string[] = []
  const listKeysCalls = { count: 0 }
  let keys: readonly string[] = world.keys ?? []
  const pushes: ((value: unknown) => void)[] = []
  let statusFails = false
  // The remote must never be reached by the exporter.
  const remote = new Proxy(
    {},
    {
      get: () => {
        throw new Error('the exporter must not call remote.*')
      },
    },
  )
  const record = (method: string) => async (args: unknown) => {
    calls.push({ method, args })
  }
  const proxy = {
    deviceId: DEVICE_ID,
    binding: { entries: [{ capName: 'media-player' }] },
    remote,
    deviceManager: {
      getDevice: async () => ({
        id: DEVICE_ID,
        name: 'Salotto',
        type: 'media-player',
        features: world.features ?? [],
      }),
    },
    state: {
      mediaPlayer: {
        subscribe: (listener: (value: unknown) => void) => {
          pushes.push(listener)
          return () => {}
        },
      },
    },
    mediaPlayer: {
      getStatus: async () => {
        if (statusFails) throw new Error('no status yet')
        return world.status ?? statusOf()
      },
      listKeys: async () => {
        listKeysCalls.count += 1
        return keys
      },
      sendKey: async (args: unknown) => {
        calls.push({ method: 'sendKey', args })
        return world.refuseKeys === true
          ? { status: 'refused', reason: 'unsupported-key' }
          : { status: 'sent', sends: 1 }
      },
      volumeUp: record('volumeUp'),
      volumeDown: record('volumeDown'),
      setMute: record('setMute'),
      turnOn: record('turnOn'),
      turnOff: record('turnOff'),
      selectSource: record('selectSource'),
    },
  }
  const ctx = boundaryFake<AddonContext>({
    logger: logger(lines),
    fetchDevice: async () => boundaryFake<DeviceProxy>(proxy),
  })
  const options = (television?: CameraMapperOptions['television']): CameraMapperOptions => ({
    decodeMemos: createHapDecodeMemos(),
    resolveFfmpeg: async () => '/deps/ffmpeg',
    hksvClipStore: null,
    hapDeviceSettings: { streamPreference: 'auto' },
    ...(television === undefined ? {} : { television }),
  })
  return {
    lines,
    calls,
    saved,
    rebuilds,
    listKeysCalls,
    setKeys: (next: readonly string[]) => {
      keys = next
    },
    failFirstStatus: () => {
      statusFails = true
      return {
        release: () => {
          statusFails = false
        },
      }
    },
    push: (value: unknown) => pushes.forEach((listener) => listener(value)),
    build: (stored?: TelevisionSettings) =>
      buildTelevisionAccessory({
        ctx,
        deviceId: String(DEVICE_ID),
        displayName: 'Salotto',
        options: options({
          settings: stored,
          save: async (next) => {
            saved.push(next)
          },
          requestRebuild: (reason) => {
            rebuilds.push(reason)
          },
        }),
      }),
  }
}

const tvOf = (accessory: { services: readonly Service[] }) =>
  accessory.services.find((s) => s.UUID === Service.Television.UUID)

const KEY_RECHECK_MS = 60_000
const afterRecheckWindow = (): void => {
  vi.setSystemTime(Date.now() + KEY_RECHECK_MS + 1)
}

describe('the television mapper', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('marks the Television service primary so the Home control view shows the input picker', async () => {
    const { build } = setup({ status: statusOf({ sources: inputsOf('HDMI 1', 'HDMI 2') }) })
    const mapper = await build()
    const tv = mapper.accessory.services.find((s) => s.UUID === Service.Television.UUID)
    expect(tv?.isPrimaryService).toBe(true)
  })

  it('routes every media player to the television kind, standalone and stable', async () => {
    expect(pickMapperKind('media-player')).toBe('television')
    const uuid = accessoryUuidFor('television', DEVICE_ID)
    expect(accessoryUuidFor('television', DEVICE_ID)).toBe(uuid)
    expect(uuid).not.toBe(accessoryUuidFor('generic', DEVICE_ID))
    expect(uuid).not.toBe(accessoryUuidFor('camera', DEVICE_ID))
    const { build } = setup()
    const mapper = await build()
    expect(mapper.accessory.category).toBe(Categories.TELEVISION)
    expect(mapper.accessory.UUID).toBe(uuid)
    expect(mapper.builtFrom.caps).toEqual(['media-player'])
  })

  it('RemoteKey ARROW_UP presses the role through mediaPlayer.sendKey, never the remote', async () => {
    const { build, calls } = setup({ keys: ['up', 'down'] })
    const { accessory } = await build()
    await tvOf(accessory)
      ?.getCharacteristic(Characteristic.RemoteKey)
      .handleSetRequest(Characteristic.RemoteKey.ARROW_UP)
    expect(calls).toEqual([{ method: 'sendKey', args: { key: 'up', repeat: 1 } }])
  })

  it('a key the player does not list is a HAP error and a tagged log line, with no call', async () => {
    const { build, calls, lines } = setup({ keys: ['up'] })
    const { accessory } = await build()
    await expect(
      tvOf(accessory)
        ?.getCharacteristic(Characteristic.RemoteKey)
        .handleSetRequest(Characteristic.RemoteKey.REWIND) ?? Promise.resolve(),
    ).rejects.toBeDefined()
    expect(calls).toEqual([])
    const refusal = lines.find((l) => l.msg.includes('not supported by the player'))
    expect(refusal?.tags['deviceId']).toBe(DEVICE_ID)
  })

  it('a key the player refuses is a HAP error too', async () => {
    const { build } = setup({ keys: ['up'], refuseKeys: true })
    const { accessory } = await build()
    await expect(
      tvOf(accessory)
        ?.getCharacteristic(Characteristic.RemoteKey)
        .handleSetRequest(Characteristic.RemoteKey.ARROW_UP) ?? Promise.resolve(),
    ).rejects.toBeDefined()
  })

  it('PowerModeSelection exists only when menu is a listed key, and presses it', async () => {
    const without = await setup({ keys: ['up'] }).build()
    expect(tvOf(without.accessory)?.testCharacteristic(Characteristic.PowerModeSelection)).toBe(
      false,
    )
    const world = setup({ keys: ['menu'] })
    const withMenu = await world.build()
    await tvOf(withMenu.accessory)
      ?.getCharacteristic(Characteristic.PowerModeSelection)
      .handleSetRequest(Characteristic.PowerModeSelection.SHOW)
    expect(world.calls).toEqual([{ method: 'sendKey', args: { key: 'menu', repeat: 1 } }])
  })

  it('has no speaker without volume steps or mute', async () => {
    const { accessory } = await setup().build()
    expect(accessory.services.some((s) => s.UUID === Service.TelevisionSpeaker.UUID)).toBe(false)
  })

  it('VolumeSelector steps the volume by one, only with MediaPlayerVolumeStep', async () => {
    const world = setup({ features: ['media-player-volume-step'] })
    const { accessory } = await world.build()
    const speaker = accessory.services.find((s) => s.UUID === Service.TelevisionSpeaker.UUID)
    const selector = speaker?.getCharacteristic(Characteristic.VolumeSelector)
    await selector?.handleSetRequest(Characteristic.VolumeSelector.INCREMENT)
    await selector?.handleSetRequest(Characteristic.VolumeSelector.DECREMENT)
    expect(world.calls).toEqual([
      { method: 'volumeUp', args: { steps: 1 } },
      { method: 'volumeDown', args: { steps: 1 } },
    ])
  })

  it('mute is read back only when the status says it is a reading', async () => {
    const world = setup({ features: ['media-player-mute'] })
    const { accessory } = await world.build()
    const mute = accessory.services
      .find((s) => s.UUID === Service.TelevisionSpeaker.UUID)
      ?.getCharacteristic(Characteristic.Mute)
    world.push(statusOf({ isMuted: true }))
    expect(mute?.value).toBe(false)
    world.push(statusOf({ isMuted: true, muteReadback: true }))
    expect(mute?.value).toBe(true)
    await mute?.handleSetRequest(false)
    expect(world.calls).toEqual([{ method: 'setMute', args: { muted: false } }])
  })

  it('offers power only while the power state is a reading', async () => {
    const assumed = setup({
      features: ['media-player-power'],
      status: statusOf({ stateSource: 'assumed', assumedFields: ['state'] }),
    })
    const a = await assumed.build()
    await expect(
      tvOf(a.accessory)?.getCharacteristic(Characteristic.Active).handleSetRequest(0) ??
        Promise.resolve(),
    ).rejects.toBeDefined()
    expect(assumed.calls).toEqual([])

    const reading = setup({ features: ['media-player-power'] })
    const r = await reading.build()
    await tvOf(r.accessory)?.getCharacteristic(Characteristic.Active).handleSetRequest(0)
    expect(reading.calls).toEqual([{ method: 'turnOff', args: {} }])
    reading.push(statusOf({ state: 'off' }))
    expect(tvOf(r.accessory)?.getCharacteristic(Characteristic.Active).value).toBe(0)
  })

  it('power is read-only while it is not a reading; a reading that arrives REBUILDS the accessory instead of editing it', async () => {
    const world = setup({
      features: ['media-player-power'],
      status: statusOf({ stateSource: 'assumed', assumedFields: ['state'] }),
    })
    const { accessory } = await world.build()
    const active = tvOf(accessory)?.getCharacteristic(Characteristic.Active)
    expect(active?.props.perms).toEqual([Perms.PAIRED_READ, Perms.NOTIFY])
    world.push(statusOf({ state: 'off' }))
    expect(active?.props.perms).toEqual([Perms.PAIRED_READ, Perms.NOTIFY])
    expect(world.rebuilds).toEqual(['the power state changed its reading'])
    expect(active?.value).toBe(Characteristic.Active.INACTIVE)
    world.push(statusOf({ state: 'on' }))
    expect(active?.value).toBe(Characteristic.Active.ACTIVE)
    world.push(statusOf({ state: 'surprise' }))
    expect(active?.value).toBe(Characteristic.Active.ACTIVE)
    world.push(statusOf({ state: 'off' }))
    world.push(statusOf({ state: 'surprise' }))
    expect(active?.value).toBe(Characteristic.Active.INACTIVE)
  })

  it('offers Active from a resolved power key at build, without the feature flag', async () => {
    const world = setup({ keys: ['power'] })
    const { accessory } = await world.build()
    expect(tvOf(accessory)?.getCharacteristic(Characteristic.Active).props.perms).toEqual([
      Perms.PAIRED_READ,
      Perms.PAIRED_WRITE,
      Perms.NOTIFY,
    ])
    expect(world.rebuilds).toEqual([])
  })

  it('asks for a rebuild once when the resolved key set gains a power key', async () => {
    const world = setup({ keys: ['up'] })
    await world.build()
    afterRecheckWindow()
    world.push(statusOf())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(world.rebuilds).toEqual([])
    world.setKeys(['up', 'power'])
    afterRecheckWindow()
    world.push(statusOf())
    await new Promise((resolve) => setTimeout(resolve, 0))
    afterRecheckWindow()
    world.push(statusOf())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(world.rebuilds).toEqual(['the resolved key set changed'])
  })

  it('keys that move outside the power ones never rebuild', async () => {
    const world = setup({ keys: ['up'] })
    await world.build()
    world.setKeys(['up', 'menu', 'home'])
    afterRecheckWindow()
    world.push(statusOf())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(world.rebuilds).toEqual([])
  })

  it('reads the key list at most once per interval, however many statuses arrive', async () => {
    const world = setup({ keys: ['up'] })
    await world.build()
    const atBuild = world.listKeysCalls.count
    for (let i = 0; i < 5; i += 1) world.push(statusOf())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(world.listKeysCalls.count).toBe(atBuild)
    afterRecheckWindow()
    for (let i = 0; i < 5; i += 1) world.push(statusOf())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(world.listKeysCalls.count).toBe(atBuild + 1)
  })

  it('an offered power switch survives the state flapping between reported and assumed', async () => {
    const world = setup({ features: ['media-player-power'] })
    const { accessory } = await world.build()
    const active = tvOf(accessory)?.getCharacteristic(Characteristic.Active)
    expect(active?.props.perms).toContain(Perms.PAIRED_WRITE)
    for (let i = 0; i < 3; i += 1) {
      world.push(statusOf({ stateSource: 'assumed', assumedFields: ['state'] }))
      world.push(statusOf())
    }
    expect(world.rebuilds).toEqual([])
  })

  it('without a power control the television never claims ON before a state arrives', async () => {
    const world = setup({ features: [] })
    world.failFirstStatus()
    const { accessory } = await world.build()
    const active = tvOf(accessory)?.getCharacteristic(Characteristic.Active)
    expect(active?.value).toBe(Characteristic.Active.INACTIVE)
    world.push(
      statusOf({
        state: 'on',
        stateSource: 'assumed',
        assumedFields: ['state'],
      }),
    )
    expect(active?.value).toBe(Characteristic.Active.ACTIVE)
  })

  it('a player without power control never offers a power switch', async () => {
    const { build } = setup({ features: [] })
    const { accessory } = await build()
    expect(tvOf(accessory)?.getCharacteristic(Characteristic.Active).props.perms).toEqual([
      Perms.PAIRED_READ,
      Perms.NOTIFY,
    ])
  })

  it('inputs read after a failed first status are added in place and persisted', async () => {
    const failing = setup()
    // A first status that is missing: the build has no source to publish.
    const firstStatus = failing.failFirstStatus()
    const { accessory } = await failing.build({ inputs: { Old: { identifier: 4 } } })
    firstStatus.release()
    const count = () => accessory.services.filter((s) => s.UUID === Service.InputSource.UUID).length
    expect(count()).toBe(0)
    failing.push(statusOf({ sources: inputsOf('Old', 'HDMI 1') }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(count()).toBe(2)
    expect(failing.saved.at(-1)?.inputs).toEqual({
      Old: { identifier: 4 },
      'HDMI 1': { identifier: 5 },
    })
    failing.push(statusOf({ sources: inputsOf('Old', 'HDMI 1', 'Apple TV') }))
    expect(count()).toBe(3)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(failing.saved.at(-1)?.inputs['Apple TV']).toEqual({ identifier: 6 })
  })

  it('publishes every declared source (channels, apps, inputs) typed by its kind, in declared order, selects by name', async () => {
    const world = setup({
      status: statusOf({
        sources: [
          { name: 'HDMI 1', kind: 'input' },
          { name: 'Rai 1', kind: 'channel' },
          { name: 'Netflix', kind: 'app' },
        ],
      }),
    })
    const { accessory } = await world.build()
    const inputs = accessory.services.filter((s) => s.UUID === Service.InputSource.UUID)
    expect(inputs.map((s) => s.getCharacteristic(Characteristic.ConfiguredName).value)).toEqual([
      'HDMI 1',
      'Rai 1',
      'Netflix',
    ])
    expect(inputs.map((s) => s.getCharacteristic(Characteristic.InputSourceType).value)).toEqual([
      Characteristic.InputSourceType.HDMI,
      Characteristic.InputSourceType.TUNER,
      Characteristic.InputSourceType.APPLICATION,
    ])
    await tvOf(accessory)?.getCharacteristic(Characteristic.ActiveIdentifier).handleSetRequest(2)
    expect(world.calls).toEqual([{ method: 'selectSource', args: { source: 'Rai 1' } }])
  })

  it('publishes DisplayOrder as the TLV of the input identifiers in order, and InputDeviceType per kind', async () => {
    const world = setup({
      status: statusOf({
        sources: [
          { name: 'HDMI 1', kind: 'input' },
          { name: 'Rai 1', kind: 'channel' },
          { name: 'Netflix', kind: 'app' },
        ],
      }),
    })
    const { accessory } = await world.build({
      inputs: { 'HDMI 1': { identifier: 7 }, 'Rai 1': { identifier: 300 }, Netflix: { identifier: 2 } },
    })
    const raw = tvOf(accessory)?.getCharacteristic(Characteristic.DisplayOrder).value
    expect(typeof raw).toBe('string')
    const buf = Buffer.from(String(raw), 'base64')
    const ids: number[] = []
    for (let at = 0; at < buf.length; ) {
      const type = buf[at]
      const len = buf[at + 1] ?? 0
      if (type === 0x01) ids.push(buf.readUInt32LE(at + 2))
      else expect(len).toBe(0)
      at += 2 + len
    }
    expect(ids).toEqual([7, 300, 2])
    expect(decode(buf)[0x01]).toBeDefined()
    const inputs = accessory.services.filter((s) => s.UUID === Service.InputSource.UUID)
    expect(inputs.map((s) => s.getCharacteristic(Characteristic.InputDeviceType).value)).toEqual([
      Characteristic.InputDeviceType.OTHER,
      Characteristic.InputDeviceType.TUNER,
      Characteristic.InputDeviceType.OTHER,
    ])
  })

  it('DisplayOrder follows an input gained in place', async () => {
    const failing = setup({ status: statusOf({ sources: inputsOf('A') }) })
    const { accessory } = await failing.build()
    failing.push(statusOf({ sources: inputsOf('A', 'B') }))
    await Promise.resolve()
    const buf = Buffer.from(
      String(tvOf(accessory)?.getCharacteristic(Characteristic.DisplayOrder).value),
      'base64',
    )
    expect(buf.length).toBe(6 + 2 + 6)
  })

  it('a 34-source TV (30 channels, 1 HDMI, 3 apps) publishes 34 inputs; a channel selects by name', async () => {
    const sources = [
      ...Array.from({ length: 30 }, (_, i) => ({ name: `Canale ${i + 1}`, kind: 'channel' })),
      { name: 'HDMI 1', kind: 'input' },
      { name: 'Netflix', kind: 'app' },
      { name: 'YouTube', kind: 'app' },
      { name: 'Prime', kind: 'app' },
    ]
    const world = setup({ status: statusOf({ sources }) })
    const { accessory } = await world.build()
    const inputs = accessory.services.filter((s) => s.UUID === Service.InputSource.UUID)
    expect(inputs).toHaveLength(34)
    const types = inputs.map((s) => s.getCharacteristic(Characteristic.InputSourceType).value)
    expect(types.filter((t) => t === Characteristic.InputSourceType.TUNER)).toHaveLength(30)
    await tvOf(accessory)?.getCharacteristic(Characteristic.ActiveIdentifier).handleSetRequest(7)
    expect(world.calls).toEqual([{ method: 'selectSource', args: { source: 'Canale 7' } }])
  })

  it('persists new identifiers and the name and visibility the operator sets', async () => {
    const world = setup({ status: statusOf({ sources: inputsOf('HDMI 1') }) })
    const { accessory } = await world.build()
    await Promise.resolve()
    expect(world.saved.at(-1)?.inputs['HDMI 1']).toEqual({ identifier: 1 })
    const input = accessory.services.find((s) => s.UUID === Service.InputSource.UUID)
    await input?.getCharacteristic(Characteristic.ConfiguredName).handleSetRequest('Sky')
    await input
      ?.getCharacteristic(Characteristic.TargetVisibilityState)
      .handleSetRequest(Characteristic.TargetVisibilityState.HIDDEN)
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(world.saved.at(-1)?.inputs['HDMI 1']).toEqual({
      identifier: 1,
      configuredName: 'Sky',
      hidden: true,
    })
  })

  it('rebuilt from stored settings, an input keeps its identifier, name and visibility', async () => {
    const world = setup({ status: statusOf({ sources: inputsOf('New', 'HDMI 1') }) })
    const { accessory } = await world.build({
      inputs: { 'HDMI 1': { identifier: 5, configuredName: 'Sky', hidden: true } },
    })
    const inputs = accessory.services.filter((s) => s.UUID === Service.InputSource.UUID)
    const byId = new Map(
      inputs.map((s) => [
        s.getCharacteristic(Characteristic.Identifier).value,
        {
          name: s.getCharacteristic(Characteristic.ConfiguredName).value,
          shown: s.getCharacteristic(Characteristic.CurrentVisibilityState).value,
        },
      ]),
    )
    expect(byId.get(5)).toEqual({
      name: 'Sky',
      shown: Characteristic.CurrentVisibilityState.HIDDEN,
    })
    expect(byId.get(6)?.name).toBe('New')
  })
})
