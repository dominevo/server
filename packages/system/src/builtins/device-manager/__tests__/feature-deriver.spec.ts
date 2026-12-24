/**
 * The scheduling half of #459: when the persisted features are re-derived and
 * what a failed or empty read is allowed to do. What a settle MEANS is pinned
 * in `derived-features.spec.ts` (the addon end to end) and in the types spec.
 */
import type {
  DeviceBindingEntry,
  IEventBus,
  IScopedLogger,
  KeptFeature,
  SystemEvent,
} from '@dominevo/types'
import { COMPOSER_ADDON_ID, DeviceFeature, EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  FeatureDeriver,
  type FeatureSettleOutcome,
  subscribeFeatureDeriver,
} from '../feature-deriver.js'

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

function entry(capName: string): DeviceBindingEntry {
  return {
    capName,
    providerAddonId: 'prov',
    providerNodeId: 'hub',
    nativeAddonId: 'prov',
  }
}

/** A settle that moved the stored features and kept nothing without proof. */
const MOVED: FeatureSettleOutcome = { moved: true, kept: [] }
const NOTHING: ReadonlySet<string> = new Set()
const STILL: FeatureSettleOutcome = { moved: false, kept: [] }

function gate(): { open: () => void; wait: Promise<void> } {
  let open: () => void = () => {}
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, wait }
}

describe('FeatureDeriver', () => {
  it('settles from the bindings it just read', async () => {
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [entry('ptz')],
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(apply).toHaveBeenCalledWith(7, [entry('ptz')], NOTHING)
  })

  it('collapses a burst for one device into the run already waiting', async () => {
    const first = gate()
    const started = gate()
    let reads = 0
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => {
        reads += 1
        if (reads === 1) {
          started.open()
          await first.wait
        }
        return [entry(`cap-${reads}`)]
      },
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    const running = deriver.onBindingsChanged(7)
    await started.wait
    // Five more arrive while the first is mid-read: they share ONE follow-up run.
    const burst = [1, 2, 3, 4, 5].map(() => deriver.onBindingsChanged(7))
    first.open()
    await Promise.all([running, ...burst])
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenLastCalledWith(7, [entry('cap-2')], NOTHING)
  })

  it('never lets two settles of one device overlap', async () => {
    let inFlight = 0
    let peak = 0
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [entry('ptz')],
      allBindings: async () => [],
      apply: async () => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 5))
        inFlight -= 1
        return STILL
      },
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    await Promise.all([deriver.onBindingsChanged(7), deriver.onBindingsChanged(7)])
    await deriver.onBindingsChanged(7)
    expect(peak).toBe(1)
  })

  it('changes nothing when the bindings read fails (D49)', async () => {
    const apply = vi.fn(async () => MOVED)
    const log = logger()
    const deriver = new FeatureDeriver({
      bindingsOf: async () => {
        throw new Error('registry unreachable')
      },
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: log,
    })
    await deriver.onBindingsChanged(7)
    expect(apply).not.toHaveBeenCalled()
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('bindings could not be read'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('does not derive from an empty answer', async () => {
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [],
      allBindings: async () => [{ deviceId: 8, entries: [] }],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    await deriver.reconcileAll()
    expect(apply).not.toHaveBeenCalled()
  })

  it('does not derive while only default wrappers answer for the device (D315)', async () => {
    // After a hub restart the push-fed native cache starts empty, and an
    // agent can be offline: the camera then still has its `defaultActive`
    // wrapper entries, but none of its own provider's caps. Its ptz, reboot
    // and intercom are UNKNOWN, not absent.
    const wrapper = (capName: string): DeviceBindingEntry => ({
      capName,
      providerAddonId: 'pipeline',
      providerNodeId: 'hub',
      nativeAddonId: '',
    })
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [wrapper('snapshot'), wrapper('motion-detection')],
      allBindings: async () => [{ deviceId: 8, entries: [wrapper('snapshot')] }],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(await deriver.reconcileAll()).toBe(0)
    expect(apply).not.toHaveBeenCalled()
  })

  it('derives once the device provider answers from a node the registry calls online', async () => {
    const wrapped: DeviceBindingEntry = {
      capName: 'snapshot',
      providerAddonId: 'pipeline',
      providerNodeId: 'hub',
      nativeAddonId: 'prov',
    }
    const native: DeviceBindingEntry = { ...entry('ptz'), providerNodeId: 'agent-1' }
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [wrapped, native],
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: (nodeId) => nodeId === 'agent-1',
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(apply).toHaveBeenCalledWith(7, [wrapped, native], NOTHING)
  })

  it('does not derive from a cached native whose agent is offline', async () => {
    // `remoteNativeCaps` keeps an agent's natives until the caps are removed,
    // so an offline agent's camera still answers ptz/reboot/intercom from the
    // cache. Those are stale, not known: the stored features stay.
    const native: DeviceBindingEntry = { ...entry('ptz'), providerNodeId: 'agent-1' }
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [native],
      allBindings: async () => [{ deviceId: 8, entries: [native] }],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => false,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(await deriver.reconcileAll()).toBe(0)
    expect(apply).not.toHaveBeenCalled()
  })

  it('never derives a device whose own provider serves no cap (its features are declared)', async () => {
    // Intended: with no native of its own, nothing can say a feature is
    // ABSENT, so the declared set stays. A wrapper naming a native it
    // decorates does not say where that native runs.
    const wrapped: DeviceBindingEntry = {
      capName: 'snapshot',
      providerAddonId: 'pipeline',
      providerNodeId: 'hub',
      nativeAddonId: 'prov',
    }
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [wrapped],
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(apply).not.toHaveBeenCalled()
  })

  describe('the provider fact is the owning addon (planning#1509)', () => {
    const composed: DeviceBindingEntry = {
      capName: 'doorbell',
      providerAddonId: COMPOSER_ADDON_ID,
      providerNodeId: 'hub',
      nativeAddonId: COMPOSER_ADDON_ID,
    }
    const build = (owner: string | null, entries: readonly DeviceBindingEntry[]) => {
      const apply = vi.fn(async () => MOVED)
      const deriver = new FeatureDeriver({
        bindingsOf: async () => entries,
        allBindings: async () => [{ deviceId: 7, entries }],
        apply,
        claimsKnown: async () => true,
        wouldChange: async () => true,
        ownerAddonId: () => owner,
        nodeOnline: () => true,
        logger: logger(),
      })
      return { apply, deriver }
    }

    it('a composer claim alone does not say the owner is online: nothing is derived, by event or by boot', async () => {
      const { apply, deriver } = build('prov', [composed])
      await deriver.onBindingsChanged(7)
      expect(await deriver.reconcileAll()).toBe(0)
      expect(apply).not.toHaveBeenCalled()
    })

    it('a device the composer itself owns still derives from its composed caps', async () => {
      const { apply, deriver } = build(COMPOSER_ADDON_ID, [composed])
      await deriver.onBindingsChanged(7)
      expect(apply).toHaveBeenCalledWith(7, [composed], NOTHING)
    })

    it('a composer-owned camera served by its engine addon derives from the natives of the engine', async () => {
      const engine: DeviceBindingEntry = {
        capName: 'stream-catalog',
        providerAddonId: 'camera-grid',
        providerNodeId: 'hub',
        nativeAddonId: 'camera-grid',
      }
      const { apply, deriver } = build(COMPOSER_ADDON_ID, [engine])
      await deriver.onBindingsChanged(7)
      expect(await deriver.reconcileAll()).toBe(1)
      expect(apply).toHaveBeenCalledWith(7, [engine], NOTHING)
    })

    it("another addon's native does not stand in for an owner that is not the composer", async () => {
      const other: DeviceBindingEntry = {
        ...entry('ptz'),
        providerAddonId: 'other',
        nativeAddonId: 'other',
      }
      const { apply, deriver } = build('prov', [other])
      await deriver.onBindingsChanged(7)
      expect(apply).not.toHaveBeenCalled()
    })

    it('with the owner online, a cap that is no longer registered is dropped from the entries it settles from', async () => {
      const { apply, deriver } = build('prov', [composed, entry('camera-info')])
      await deriver.onBindingsChanged(7)
      expect(apply).toHaveBeenCalledWith(7, [composed, entry('camera-info')], NOTHING)
    })

    it('an unknown owner is unknown, never absent', async () => {
      const { apply, deriver } = build(null, [entry('ptz')])
      await deriver.onBindingsChanged(7)
      expect(apply).not.toHaveBeenCalled()
    })

    it('an agent-hosted owner is judged by its real node', async () => {
      const native: DeviceBindingEntry = { ...entry('ptz'), providerNodeId: 'agent-1' }
      const apply = vi.fn(async () => MOVED)
      let online = false
      const deriver = new FeatureDeriver({
        bindingsOf: async () => [composed, native],
        allBindings: async () => [],
        apply,
        claimsKnown: async () => true,
        wouldChange: async () => true,
        ownerAddonId: () => 'prov',
        nodeOnline: (nodeId) => nodeId === 'hub' || online,
        logger: logger(),
      })
      await deriver.onBindingsChanged(7)
      expect(apply).not.toHaveBeenCalled()
      online = true
      await deriver.onBindingsChanged(7)
      expect(apply).toHaveBeenCalledTimes(1)
    })
  })

  it('a write that throws is logged against the device and the others still settle', async () => {
    const log = logger()
    const apply = vi.fn(async (deviceId: number) => {
      if (deviceId === 1) throw new Error('disk full')
      return MOVED
    })
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [entry('ptz')],
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')] },
        { deviceId: 2, entries: [entry('ptz')] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: log,
    })
    expect(await deriver.reconcileAll()).toBe(1)
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('stored features left as they were'),
      expect.objectContaining({ tags: { deviceId: 1 } }),
    )
  })

  it('the boot reconcile repairs what a dropped event never settled', async () => {
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [entry('ptz')],
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')] },
        { deviceId: 2, entries: [entry('reboot')] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    expect(await deriver.reconcileAll()).toBe(2)
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('the boot reconcile reads a device again at its turn: an event that settled it meanwhile is not overwritten (planning#1509)', async () => {
    const hold = gate()
    const started = gate()
    // What the registry says NOW; the fleet snapshot below is older than this.
    const live = new Map<number, readonly DeviceBindingEntry[]>([
      [1, [entry('ptz')]],
      [2, [entry('camera-info')]],
    ])
    const applied: Array<{ deviceId: number; caps: string[] }> = []
    const apply = vi.fn(async (deviceId: number, entries: readonly DeviceBindingEntry[]) => {
      applied.push({ deviceId, caps: entries.map((e) => e.capName) })
      if (deviceId === 1 && applied.length === 1) {
        started.open()
        await hold.wait
      }
      return MOVED
    })
    const deriver = new FeatureDeriver({
      bindingsOf: async (deviceId) => live.get(deviceId) ?? [],
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')] },
        { deviceId: 2, entries: [entry('camera-info')] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    const reconcile = deriver.reconcileAll()
    await started.wait
    // Device 2's provider registers while the pass is still on device 1: the event settles it full.
    live.set(2, [entry('camera-info'), entry('ptz')])
    await deriver.onBindingsChanged(2)
    hold.open()
    await reconcile
    const lastOf2 = applied.filter((a) => a.deviceId === 2).at(-1)
    expect(lastOf2?.caps).toEqual(['camera-info', 'ptz'])
  })

  it('says where a settle came from, and when the boot pass found bindings newer than its fleet read', async () => {
    const log = logger()
    const snapshot = [entry('camera-info')]
    let live: readonly DeviceBindingEntry[] = [entry('camera-info'), entry('ptz')]
    const deriver = new FeatureDeriver({
      bindingsOf: async () => live,
      allBindings: async () => [{ deviceId: 2, entries: snapshot }],
      apply: async () => MOVED,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: log,
    })
    await deriver.reconcileAll()
    expect(log.info).toHaveBeenCalledWith(
      expect.stringContaining('newer bindings than its fleet read'),
      expect.objectContaining({ tags: { deviceId: 2 }, meta: { origin: 'boot' } }),
    )
    live = [entry('camera-info')]
    await deriver.onBindingsChanged(2)
    expect(log.debug).toHaveBeenCalledWith(
      'feature settle',
      expect.objectContaining({
        tags: { deviceId: 2 },
        meta: expect.objectContaining({ origin: 'event' }),
      }),
    )
  })

  it('the fleet read only screens: a device that would not change is never read again, and moved counts the applied ones', async () => {
    const bindingsOf = vi.fn(async () => [entry('ptz')])
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf,
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')] },
        { deviceId: 2, entries: [entry('ptz')] },
        { deviceId: 3, entries: [entry('ptz')] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async (deviceId) => deviceId === 2,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    expect(await deriver.reconcileAll()).toBe(1)
    expect(bindingsOf).toHaveBeenCalledTimes(1)
    expect(bindingsOf).toHaveBeenCalledWith(2)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('a failed fleet read skips the reconcile instead of settling from nothing', async () => {
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf: async () => [],
      allBindings: async () => {
        throw new Error('sqlite busy')
      },
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    expect(await deriver.reconcileAll()).toBe(0)
    expect(apply).not.toHaveBeenCalled()
  })
})

describe('subscribeFeatureDeriver', () => {
  it('settles the device a DeviceBindingsChanged names, and stops on unsubscribe', async () => {
    const captured: { handler: ((event: SystemEvent) => void) | null } = { handler: null }
    const unsubscribe = vi.fn()
    const bus = {
      emit: vi.fn(),
      getRecent: () => [],
      subscribe: (filter: { category: string }, h: (event: SystemEvent) => void) => {
        expect(filter.category).toBe(EventCategory.DeviceBindingsChanged)
        captured.handler = h
        return unsubscribe
      },
    } as unknown as IEventBus
    const onBindingsChanged = vi.fn(async () => {})
    const deriver = Object.assign(
      new FeatureDeriver({
        bindingsOf: async () => [],
        allBindings: async () => [],
        apply: async () => STILL,
        claimsKnown: async () => true,
        wouldChange: async () => true,
        ownerAddonId: () => 'prov',
        nodeOnline: () => true,
        logger: logger(),
      }),
      { onBindingsChanged },
    )
    const stop = subscribeFeatureDeriver(bus, deriver)
    captured.handler?.({
      id: 'e',
      timestamp: new Date(),
      source: { type: 'device', id: 9 },
      category: EventCategory.DeviceBindingsChanged,
      data: {
        deviceId: 9,
        capName: 'ptz',
        reason: 'native-registered',
        addonId: 'a',
        nodeId: 'n',
      },
    })
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, undefined)
    captured.handler?.({
      id: 'f',
      timestamp: new Date(),
      source: { type: 'device', id: 9 },
      category: EventCategory.DeviceBindingsChanged,
      data: {
        deviceId: 9,
        capName: 'ptz',
        reason: 'native-unregistered',
        addonId: 'a',
        nodeId: 'n',
      },
    })
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, 'ptz')
    stop()
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('reads the claims BEFORE the bindings, so a load that succeeds on this call is in the entries', async () => {
    let claimsLoaded = false
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      claimsKnown: async () => {
        claimsLoaded = true
        return true
      },
      // The composed cap is in the bindings only once the claims are loaded.
      bindingsOf: async () => [entry('prov-cap'), ...(claimsLoaded ? [entry('doorbell')] : [])],
      allBindings: async () => [
        { deviceId: 8, entries: [entry('prov-cap'), ...(claimsLoaded ? [entry('doorbell')] : [])] },
      ],
      apply,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(apply).toHaveBeenLastCalledWith(7, [entry('prov-cap'), entry('doorbell')], NOTHING)
    claimsLoaded = false
    await deriver.reconcileAll()
    expect(apply).toHaveBeenLastCalledWith(8, [entry('prov-cap'), entry('doorbell')], NOTHING)
  })
})

describe('FeatureDeriver: removal needs a retraction (planning#1510)', () => {
  interface Built {
    readonly deriver: FeatureDeriver
    readonly retractedSeen: string[][]
    readonly log: IScopedLogger
    readonly world: { entries: DeviceBindingEntry[]; kept: KeptFeature[]; failApply: boolean }
  }

  function build(): Built {
    const world: Built['world'] = { entries: [entry('camera-info')], kept: [], failApply: false }
    const retractedSeen: string[][] = []
    const log = logger()
    const deriver = new FeatureDeriver({
      bindingsOf: async () => world.entries,
      allBindings: async () => [{ deviceId: 7, entries: world.entries }],
      apply: async (_deviceId, _entries, retracted) => {
        if (world.failApply) throw new Error('disk full')
        retractedSeen.push([...retracted].sort())
        return { moved: false, kept: world.kept }
      },
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      logger: log,
    })
    return { deriver, retractedSeen, log, world }
  }

  it('a settle with no retraction hands none to the write: by event, by frame, by boot', async () => {
    const { deriver, retractedSeen } = build()
    await deriver.onBindingsChanged(7)
    await deriver.onChildCapsChanged(7, [])
    await deriver.reconcileAll()
    expect(retractedSeen).toEqual([[], [], []])
  })

  it('a retraction reaches the settle that follows it and no later one', async () => {
    const { deriver, retractedSeen } = build()
    await deriver.onBindingsChanged(7, 'ptz')
    await deriver.onChildCapsChanged(7, ['siren', 'reboot'])
    await deriver.onBindingsChanged(7)
    expect(retractedSeen).toEqual([['ptz'], ['reboot', 'siren'], []])
  })

  it('a retraction heard while a settle waits belongs to that settle', async () => {
    const { deriver, retractedSeen } = build()
    const first = deriver.onBindingsChanged(7, 'ptz')
    const second = deriver.onBindingsChanged(7, 'siren')
    await Promise.all([first, second])
    expect(retractedSeen).toEqual([['ptz', 'siren']])
  })

  it('a retraction is spent by a settle the gate deferred: it never waits for a later boot', async () => {
    const { deriver, retractedSeen, world } = build()
    world.entries = []
    await deriver.onBindingsChanged(7, 'ptz')
    world.entries = [entry('camera-info')]
    await deriver.onBindingsChanged(7)
    expect(retractedSeen).toEqual([[]])
  })

  it('a retraction whose write threw is handed to the next settle', async () => {
    const { deriver, retractedSeen, world } = build()
    world.failApply = true
    await deriver.onBindingsChanged(7, 'ptz')
    world.failApply = false
    await deriver.onBindingsChanged(7)
    expect(retractedSeen).toEqual([['ptz']])
  })

  it('a kept feature is said once per device and cap, with the device tag, and again after it came back', async () => {
    const { deriver, log, world } = build()
    const said = (): unknown[][] =>
      vi
        .mocked(log.info)
        .mock.calls.filter(([message]) => message.startsWith('stored feature kept'))
    world.kept = [{ feature: DeviceFeature.PanTiltZoom, cap: 'ptz' }]
    await deriver.onBindingsChanged(7)
    await deriver.onBindingsChanged(7)
    expect(said()).toEqual([
      [
        expect.any(String),
        { tags: { deviceId: 7 }, meta: { feature: DeviceFeature.PanTiltZoom, capName: 'ptz' } },
      ],
    ])
    world.kept = []
    await deriver.onBindingsChanged(7)
    world.kept = [{ feature: DeviceFeature.PanTiltZoom, cap: 'ptz' }]
    await deriver.onBindingsChanged(7)
    expect(said()).toHaveLength(2)
  })
})
