/**
 * The tile answered right after a command carries the state the hub HOLDS (D1061), not the one
 * before it (planning#1443): the real mirror, the real command hold, the real hero service.
 */

import type { CapCaller, CommandHoldOptions, DeviceTile, IScopedLogger } from '@dominevo/types'
import { DeviceRole, DeviceType, SWITCH_DEFAULT_OPTIONS } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetCommandObserverRegistryForTests,
  getCommandObserverRegistry,
  runObservedCommand,
} from '../../../kernel/command-observation.js'
import { harness } from '../../device-manager/__tests__/mirror-harness.js'
import { startCommandHolds } from '../../device-manager/command-holds-wiring.js'
import { HeroLayoutService } from '../hero-layout-service.js'
import { heroSliceReader } from '../hero-layout-slice.js'

const DEVICE = 7
const NOW = 1_700_000_000_000

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

interface Facts {
  readonly type: DeviceType
  readonly role?: DeviceRole
  readonly caps: readonly string[]
}

function rig(facts: Facts, options?: Record<string, CommandHoldOptions>) {
  const h = harness()
  const stop = startCommandHolds({
    mirror: h.mirror,
    logger: quiet,
    optionsFor: (_deviceId, capName) => options?.[capName],
  })
  const hero = new HeroLayoutService({
    logger: quiet,
    now: () => NOW,
    lookups: frameworkCatalogLookup,
    reader: {
      device: async () => ({
        type: facts.type,
        role: facts.role ?? null,
        name: 'Device',
        online: true,
        features: [],
      }),
      caps: async () => facts.caps.map((capName) => ({ capName })),
      // The same query the device-manager serves: `confirmed` picks the view.
      slice: heroSliceReader(async ({ deviceId, capName, confirmed }) =>
        h.mirror.capSlice(deviceId, capName, confirmed === true ? 'confirmed' : 'effective'),
      ),
      remoteCommands: async () => 0,
      switchOptions: async () => SWITCH_DEFAULT_OPTIONS,
      powerSupplySettable: async () => true,
    },
  })
  const tile = async (): Promise<DeviceTile | null> =>
    (
      await hero.getTiles({
        items: [{ deviceId: DEVICE, ref: { kind: 'device', deviceId: DEVICE }, authority: DEVICE }],
        locale: 'en',
      })
    )[0] ?? null
  /** What the provider does: resolve the call, run it through the observed seam, re-read. */
  const run = async (
    resolved: Awaited<ReturnType<typeof hero.resolveTileCall>>,
    outcome: () => Promise<void> = async () => undefined,
  ): Promise<DeviceTile | null> => {
    if (resolved.status !== 'ok') throw new Error(`not resolved: ${JSON.stringify(resolved)}`)
    const { call } = resolved
    try {
      await runObservedCommand(
        (obs) => getCommandObserverRegistry().observe(obs),
        {
          capName: call.cap,
          method: call.method,
          args: { deviceId: DEVICE, ...(call.args ?? {}) },
          actor: { kind: 'user', userId: 'u', username: 'ada', credential: 'token' },
        },
        outcome,
      )
    } catch {
      // a refused command: the hold rolls back
    }
    await vi.advanceTimersByTimeAsync(0)
    return tile()
  }
  return { h, stop, hero, tile, run }
}

const SESSION: CapCaller = { userId: 'alice', isAdmin: false }

describe('the tile read right after a command shows the held state (planning#1443)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    __resetCommandObserverRegistryForTests()
  })
  afterEach(() => {
    __resetCommandObserverRegistryForTests()
    vi.useRealTimers()
  })

  it('turnOn / turnOff: the result is the commanded power, the primary flips', async () => {
    const r = rig({ type: DeviceType.Switch, caps: ['switch'] })
    r.h.mirror.applySingleCapUpdate(DEVICE, 'switch', { on: false, lastChangedAt: 1 })
    expect((await r.tile())?.primary?.id).toBe('turnOn')
    const on = await r.run(
      await r.hero.resolveTileCall({ deviceId: DEVICE, action: 'turnOn', locale: 'en' }),
    )
    expect(on?.primary?.id).toBe('turnOff')
    // The device reports it: confirmed, same tile.
    r.h.mirror.applySingleCapUpdate(DEVICE, 'switch', { on: true, lastChangedAt: 2 })
    const off = await r.run(
      await r.hero.resolveTileCall({ deviceId: DEVICE, action: 'turnOff', locale: 'en' }),
    )
    expect(off?.primary?.id).toBe('turnOn')
    r.stop()
  })

  it('cover open: the result is no longer closed', async () => {
    const r = rig({ type: DeviceType.Cover, role: DeviceRole.CoverGarage, caps: ['cover'] })
    r.h.mirror.applySingleCapUpdate(DEVICE, 'cover', {
      state: 'closed',
      position: 0,
      tiltPosition: null,
      lastChangedAt: 1,
    })
    const before = await r.tile()
    const after = await r.run(
      await r.hero.resolveTileCall({ deviceId: DEVICE, action: 'open', locale: 'en' }),
    )
    expect(after?.state).not.toBe(before?.state)
    expect(after?.primary?.id).not.toBe('open')
    r.stop()
  })

  it('a level through a control: the result carries the commanded level', async () => {
    const r = rig({ type: DeviceType.Light, caps: ['switch', 'brightness'] })
    r.h.mirror.applySingleCapUpdate(DEVICE, 'switch', { on: true, lastChangedAt: 1 })
    r.h.mirror.applySingleCapUpdate(DEVICE, 'brightness', { level: 40, lastChangedAt: 1 })
    const resolved = await r.hero.resolveControlCall({
      deviceId: DEVICE,
      controlId: 'brightness.level',
      value: 80,
      locale: 'en',
    })
    await r.run(resolved)
    expect(r.h.mirror.capSlice(DEVICE, 'brightness')).toMatchObject({ level: 80 })
    const detail = await r.hero.getHeroModel({ caller: SESSION, deviceId: DEVICE })
    expect(JSON.stringify(detail)).toContain('80')
    r.stop()
  })

  it('a lock: the result is the transition (unlocking), never the old locked nor the final state', async () => {
    const r = rig({ type: DeviceType.Lock, caps: ['lock-control'] })
    r.h.mirror.applySingleCapUpdate(DEVICE, 'lock-control', { state: 'locked', lastChangedAt: 1 })
    const after = await r.run(
      await r.hero.resolveTileCall({ deviceId: DEVICE, action: 'unlock', locale: 'en' }),
    )
    expect(after?.state).not.toBe('locked')
    expect(r.h.mirror.capSlice(DEVICE, 'lock-control')).toMatchObject({ state: 'unlocking' })
    r.stop()
  })

  it('a command the device refuses shows no held state', async () => {
    const r = rig({ type: DeviceType.Switch, caps: ['switch'] })
    r.h.mirror.applySingleCapUpdate(DEVICE, 'switch', { on: false, lastChangedAt: 1 })
    const after = await r.run(
      await r.hero.resolveTileCall({ deviceId: DEVICE, action: 'turnOn', locale: 'en' }),
      () => Promise.reject(new Error('device said no')),
    )
    expect(after?.primary?.id).toBe('turnOn')
    r.stop()
  })

  it("a command the hub holds nothing for stays honest: the tile is the device's own, still offering the command", async () => {
    const r = rig(
      { type: DeviceType.Switch, caps: ['switch'] },
      { switch: { setState: { hold: 'never' } } },
    )
    r.h.mirror.applySingleCapUpdate(DEVICE, 'switch', { on: false, lastChangedAt: 1 })
    const after = await r.run(
      await r.hero.resolveTileCall({ deviceId: DEVICE, action: 'turnOn', locale: 'en' }),
    )
    expect(after?.primary?.id).toBe('turnOn')
    expect(r.h.mirror.isHoldingDevice(DEVICE)).toBe(false)
    r.stop()
  })
})
