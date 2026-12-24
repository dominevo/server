/**
 * The scheduling half of #459: when the persisted features are re-derived and
 * what a failed or empty read is allowed to do. What a settle MEANS is pinned
 * in `derived-features.spec.ts` (the addon end to end) and in the types spec.
 */
import type { DeviceBindingEntry, IEventBus, IScopedLogger, SystemEvent } from '@dominevo/types'
import {
  COMPOSER_ADDON_ID,
  DeviceFeature,
  EventCategory,
  settleStoredFeatures,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UnboundCompanionWrapper } from '../device-bindings-store.js'
import {
  type DeviceBindingsReading,
  FeatureDeriver,
  type FeatureSettleOutcome,
  IN_PROCESS_CONNECTION,
  type ProviderRetraction,
  RETRACTION_CONFIRM_AFTER_MS,
  retractionEvidence,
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

function read(entries: readonly DeviceBindingEntry[]): DeviceBindingsReading {
  return { entries, switchedOff: [], unboundCompanionWrappers: [] }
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
      bindingsOf: async () => read([entry('ptz')]),
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
        return read([entry(`cap-${reads}`)])
      },
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([entry('ptz')]),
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
      connectionOf: () => null,
      ownerListing: () => null,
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
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([]),
      allBindings: async () => [
        { deviceId: 8, entries: [], switchedOff: [], unboundCompanionWrappers: [] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([wrapper('snapshot'), wrapper('motion-detection')]),
      allBindings: async () => [
        {
          deviceId: 8,
          entries: [wrapper('snapshot')],
          switchedOff: [],
          unboundCompanionWrappers: [],
        },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([wrapped, native]),
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: (nodeId) => nodeId === 'agent-1',
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([native]),
      allBindings: async () => [
        { deviceId: 8, entries: [native], switchedOff: [], unboundCompanionWrappers: [] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => false,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([wrapped]),
      allBindings: async () => [],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
        bindingsOf: async () => read(entries),
        allBindings: async () => [
          { deviceId: 7, entries, switchedOff: [], unboundCompanionWrappers: [] },
        ],
        apply,
        claimsKnown: async () => true,
        wouldChange: async () => true,
        ownerAddonId: () => owner,
        nodeOnline: () => true,
        connectionOf: () => null,
        ownerListing: () => null,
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
        bindingsOf: async () => read([composed, native]),
        allBindings: async () => [],
        apply,
        claimsKnown: async () => true,
        wouldChange: async () => true,
        ownerAddonId: () => 'prov',
        nodeOnline: (nodeId) => nodeId === 'hub' || online,
        connectionOf: () => null,
        ownerListing: () => null,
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
      bindingsOf: async () => read([entry('ptz')]),
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
        { deviceId: 2, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([entry('ptz')]),
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
        { deviceId: 2, entries: [entry('reboot')], switchedOff: [], unboundCompanionWrappers: [] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async (deviceId) => read(live.get(deviceId) ?? []),
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
        {
          deviceId: 2,
          entries: [entry('camera-info')],
          switchedOff: [],
          unboundCompanionWrappers: [],
        },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read(live),
      allBindings: async () => [
        { deviceId: 2, entries: snapshot, switchedOff: [], unboundCompanionWrappers: [] },
      ],
      apply: async () => MOVED,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
    const bindingsOf = vi.fn(async () => read([entry('ptz')]))
    const apply = vi.fn(async () => MOVED)
    const deriver = new FeatureDeriver({
      bindingsOf,
      allBindings: async () => [
        { deviceId: 1, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
        { deviceId: 2, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
        { deviceId: 3, entries: [entry('ptz')], switchedOff: [], unboundCompanionWrappers: [] },
      ],
      apply,
      claimsKnown: async () => true,
      wouldChange: async (deviceId) => deviceId === 2,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
      bindingsOf: async () => read([]),
      allBindings: async () => {
        throw new Error('sqlite busy')
      },
      apply,
      claimsKnown: async () => true,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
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
        bindingsOf: async () => read([]),
        allBindings: async () => [],
        apply: async () => STILL,
        claimsKnown: async () => true,
        wouldChange: async () => true,
        ownerAddonId: () => 'prov',
        nodeOnline: () => true,
        connectionOf: () => null,
        ownerListing: () => null,
        logger: logger(),
      }),
      { onBindingsChanged },
    )
    const stop = subscribeFeatureDeriver(bus, deriver, 'hub')
    const said = (
      capName: string,
      reason: 'native-registered' | 'native-unregistered' | 'wrapper-deactivated',
      nodeId: string,
    ): void => {
      captured.handler?.({
        id: `${capName}-${reason}-${nodeId}`,
        timestamp: new Date(),
        source: { type: 'device', id: 9 },
        category: EventCategory.DeviceBindingsChanged,
        data: { deviceId: 9, capName, reason, addonId: 'a', nodeId },
      })
    }
    said('ptz', 'native-registered', 'hub/a')
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, [])
    // A hub child's unregister settles the device and is no candidate: its frame is.
    said('ptz', 'native-unregistered', 'hub/a')
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, [])
    // Nor is an agent's: the hub cannot name the connection it was said on.
    said('ptz', 'native-unregistered', 'agent-1')
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, [])
    // The operator's switch-off is read from the persisted binding by the settle.
    said('ptz-autotrack', 'wrapper-deactivated', 'hub')
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, [])
    // The hub's own process is one fixed connection.
    said('ptz', 'native-unregistered', 'hub')
    expect(onBindingsChanged).toHaveBeenLastCalledWith(9, [
      { capName: 'ptz', addonId: 'a', nodeId: 'hub', connection: IN_PROCESS_CONNECTION },
    ])
    expect(onBindingsChanged).toHaveBeenCalledTimes(5)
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
      bindingsOf: async () =>
        read([entry('prov-cap'), ...(claimsLoaded ? [entry('doorbell')] : [])]),
      allBindings: async () => [
        {
          deviceId: 8,
          entries: [entry('prov-cap'), ...(claimsLoaded ? [entry('doorbell')] : [])],
          switchedOff: [],
          unboundCompanionWrappers: [],
        },
      ],
      apply,
      wouldChange: async () => true,
      ownerAddonId: () => 'prov',
      nodeOnline: () => true,
      connectionOf: () => null,
      ownerListing: () => null,
      logger: logger(),
    })
    await deriver.onBindingsChanged(7)
    expect(apply).toHaveBeenLastCalledWith(7, [entry('prov-cap'), entry('doorbell')], NOTHING)
    claimsLoaded = false
    await deriver.reconcileAll()
    expect(apply).toHaveBeenLastCalledWith(8, [entry('prov-cap'), entry('doorbell')], NOTHING)
  })
})

describe('FeatureDeriver: a provider retraction is a candidate, confirmed by a second look (planning#1510)', () => {
  const OWNER = 'provider-x'
  const NODE = `hub/${OWNER}`
  const ALL = [DeviceFeature.Rebootable, DeviceFeature.TwoWayAudio, DeviceFeature.PanTiltZoom]
  const CAPS = ['camera-info', 'ptz', 'reboot', 'intercom']

  interface World {
    readonly deriver: FeatureDeriver
    readonly log: IScopedLogger
    readonly bound: Set<string>
    readonly reads: () => number
    stored: readonly string[]
    connection: string | null
    failRead: boolean
    failWrite: boolean
    claims: boolean
    switchedOff: string[]
    /** Has the owner listed the device on its connection? */
    listed: boolean
    unboundCompanionWrappers: UnboundCompanionWrapper[]
    /** Awaited by every bindings read after it took its entries, when set. */
    reading: Promise<void> | null
  }

  function world(stored: readonly string[] = ALL): World {
    let reads = 0
    const log = logger()
    const w: World = {
      deriver: new FeatureDeriver({
        bindingsOf: async () => {
          reads += 1
          if (w.failRead) throw new Error('store busy')
          const reading: DeviceBindingsReading = {
            entries: [...w.bound].map((capName) => ({
              capName,
              providerAddonId: OWNER,
              providerNodeId: 'hub',
              nativeAddonId: OWNER,
            })),
            switchedOff: [...w.switchedOff],
            unboundCompanionWrappers: [...w.unboundCompanionWrappers],
          }
          if (w.reading !== null) await w.reading
          return reading
        },
        allBindings: async () => [],
        apply: async (_deviceId, entries, retracted) => {
          if (w.failWrite) throw new Error('disk full')
          const settled = settleStoredFeatures(entries, w.stored, retracted)
          const moved = settled.features.join() !== w.stored.join()
          w.stored = settled.features
          return { moved, kept: settled.kept }
        },
        wouldChange: async () => false,
        ownerAddonId: () => OWNER,
        nodeOnline: () => true,
        connectionOf: (nodeId) => (nodeId === NODE ? w.connection : null),
        ownerListing: () =>
          w.connection === null || !w.listed
            ? null
            : {
                addonId: OWNER,
                nodeId: NODE,
                connection: w.connection,
                capNames: [...w.bound],
              },
        claimsKnown: async () => w.claims,
        logger: log,
      }),
      log,
      bound: new Set(CAPS),
      reads: () => reads,
      stored,
      connection: `${NODE}#1`,
      failRead: false,
      failWrite: false,
      claims: true,
      switchedOff: [],
      listed: true,
      unboundCompanionWrappers: [],
      reading: null,
    }
    return w
  }

  const said = (w: World, capName: string): ProviderRetraction => ({
    capName,
    addonId: OWNER,
    nodeId: NODE,
    connection: w.connection ?? 'closed',
  })
  /** The provider stops serving `capName` on its current connection. */
  const drop = (w: World, capName: string): Promise<void> => {
    w.bound.delete(capName)
    return w.deriver.onBindingsChanged(7, [said(w, capName)], 'child-frame')
  }
  /** The provider serves `capName` (again). */
  const serve = (w: World, capName: string): Promise<void> => {
    w.bound.add(capName)
    return w.deriver.onBindingsChanged(7)
  }
  const after = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('removes nothing when it is said, and removes the feature at the second look on the same connection', async () => {
    const w = world()
    await drop(w, 'ptz')
    expect(w.stored).toEqual(ALL)
    await after(RETRACTION_CONFIRM_AFTER_MS - 1)
    expect(w.stored).toEqual(ALL)
    await after(1)
    expect(w.stored).toEqual([DeviceFeature.Rebootable, DeviceFeature.TwoWayAudio])
    expect(w.log.info).toHaveBeenCalledWith(
      'provider retraction confirmed by a second look',
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it.each([
    0, 5, 200,
  ])('a provider that stops, its caps going %i ms apart, costs the device nothing', async (gap) => {
    const w = world()
    for (const capName of ['ptz', 'reboot', 'intercom', 'camera-info']) {
      void drop(w, capName)
      await after(gap)
    }
    w.connection = null
    await after(RETRACTION_CONFIRM_AFTER_MS * 3)
    expect(w.stored).toEqual(ALL)
  })

  it('a provider that stops while another cap of the device is still served costs nothing either', async () => {
    const w = world()
    for (const capName of ['ptz', 'reboot', 'intercom']) await drop(w, capName)
    // `camera-info` never went: the owner gate is open for every settle.
    w.connection = null
    await after(RETRACTION_CONFIRM_AFTER_MS * 3)
    expect(w.stored).toEqual(ALL)
  })

  it('stop, then restart inside the wait: the new connection inherits no candidate', async () => {
    const w = world()
    for (const capName of [...CAPS].reverse()) await drop(w, capName)
    w.connection = null
    await after(10_000)
    w.connection = `${NODE}#2`
    await serve(w, 'camera-info')
    await after(RETRACTION_CONFIRM_AFTER_MS * 10)
    // The other caps registered minutes later, or never: either way nothing was removed.
    expect(w.stored).toEqual(ALL)
  })

  it('stop, then restart after the wait: nothing was removed while it was away, nor when it came back', async () => {
    const w = world()
    for (const capName of [...CAPS].reverse()) await drop(w, capName)
    w.connection = null
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
    w.connection = `${NODE}#2`
    await serve(w, 'camera-info')
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
  })

  it('a crash says nothing, and the successor restoring one cap first removes nothing', async () => {
    const w = world()
    w.connection = null
    w.bound.clear()
    await w.deriver.onBindingsChanged(7)
    w.connection = `${NODE}#2`
    await serve(w, 'camera-info')
    await after(RETRACTION_CONFIRM_AFTER_MS * 10)
    expect(w.stored).toEqual(ALL)
  })

  it('a replaced connection: what the old one retracted is not the word of the one that took its place', async () => {
    const w = world()
    await drop(w, 'ptz')
    // The successor connects before the wait is over and serves the rest.
    w.connection = `${NODE}#2`
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
    expect(w.log.debug).toHaveBeenCalledWith(
      'provider retraction discarded — its connection closed or was replaced',
      expect.objectContaining({ tags: { deviceId: 7, addonId: OWNER } }),
    )
  })

  it('a failed read during a stop keeps the candidates, and they still die with the connection', async () => {
    const w = world()
    w.failRead = true
    for (const capName of [...CAPS].reverse()) void drop(w, capName)
    await after(100)
    w.connection = null
    w.failRead = false
    w.connection = `${NODE}#2`
    await serve(w, 'camera-info')
    await after(RETRACTION_CONFIRM_AFTER_MS * 3)
    expect(w.stored).toEqual(ALL)
  })

  it('unknown claims during a stop leave nothing behind for the restart', async () => {
    const w = world()
    w.claims = false
    for (const capName of [...CAPS].reverse()) void drop(w, capName)
    await after(100)
    w.claims = true
    w.connection = `${NODE}#2`
    await serve(w, 'camera-info')
    await after(RETRACTION_CONFIRM_AFTER_MS * 3)
    expect(w.stored).toEqual(ALL)
  })

  it('a look whose read failed decides nothing; the next look applies the same test', async () => {
    const w = world()
    await drop(w, 'ptz')
    w.failRead = true
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.stored).toEqual(ALL)
    w.failRead = false
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.stored).not.toContain(DeviceFeature.PanTiltZoom)

    const gone = world()
    await drop(gone, 'ptz')
    gone.failRead = true
    await after(RETRACTION_CONFIRM_AFTER_MS)
    gone.failRead = false
    gone.connection = null
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(gone.stored).toEqual(ALL)
  })

  it('a look whose write failed keeps the candidate for the next look', async () => {
    const w = world()
    await drop(w, 'ptz')
    w.failWrite = true
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.stored).toEqual(ALL)
    w.failWrite = false
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.stored).not.toContain(DeviceFeature.PanTiltZoom)
  })

  it('a cap that is bound again before the look ends its candidate', async () => {
    const w = world()
    await drop(w, 'ptz')
    await after(1_000)
    await serve(w, 'ptz')
    w.bound.delete('ptz')
    // Not bound at the look, and nobody retracted it since: kept.
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
  })

  it('a settle that started reading before the retraction does not judge it', async () => {
    const w = world()
    let open: () => void = () => {}
    w.reading = new Promise<void>((resolve) => {
      open = resolve
    })
    const stale = w.deriver.onBindingsChanged(7)
    await after(0)
    // The read in flight still holds `ptz` bound; the retraction lands now.
    const retracting = drop(w, 'ptz')
    w.reading = null
    open()
    await Promise.all([stale, retracting])
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.stored).not.toContain(DeviceFeature.PanTiltZoom)
  })

  it('an event-driven settle is a second look too, once the wait is over', async () => {
    const w = world()
    await drop(w, 'ptz')
    await after(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    await w.deriver.onBindingsChanged(7)
    expect(w.stored).toEqual(ALL)
    w.failRead = true
    await after(1_000)
    w.failRead = false
    await w.deriver.onBindingsChanged(7)
    expect(w.stored).not.toContain(DeviceFeature.PanTiltZoom)
  })

  it('one look per device: candidates made together cost one read, later ones one more', async () => {
    const w = world()
    await drop(w, 'ptz')
    await drop(w, 'reboot')
    const before = w.reads()
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.reads() - before).toBe(1)
    expect(w.stored).toEqual([DeviceFeature.TwoWayAudio])
    expect(vi.getTimerCount()).toBe(0)

    await after(5_000)
    await drop(w, 'intercom')
    await after(10_000)
    // The same connection saying it again does not restart the wait.
    await w.deriver.onBindingsChanged(7, [said(w, 'intercom')], 'child-frame')
    expect(vi.getTimerCount()).toBe(1)
    await after(RETRACTION_CONFIRM_AFTER_MS - 10_000)
    expect(w.stored).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('the whole device torn down on a live connection takes no feature: its owner serves nothing', async () => {
    const w = world()
    for (const capName of [...CAPS].reverse()) await drop(w, capName)
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
    // Nothing is left to look at again.
    expect(vi.getTimerCount()).toBe(0)
    await serve(w, 'camera-info')
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
  })

  it('a device removed while a look is pending is never read again, and a settle in flight leaves no timer', async () => {
    const w = world()
    await drop(w, 'ptz')
    expect(vi.getTimerCount()).toBe(1)
    w.deriver.forget(7)
    expect(vi.getTimerCount()).toBe(0)
    const before = w.reads()
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.reads()).toBe(before)
    expect(w.stored).toEqual(ALL)

    // Removed while a settle is reading: what the settle finishes with is not put back.
    let open: () => void = () => {}
    w.reading = new Promise<void>((resolve) => {
      open = resolve
    })
    const settling = drop(w, 'reboot')
    await after(0)
    w.deriver.forget(7)
    open()
    await settling
    expect(vi.getTimerCount()).toBe(0)
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
  })

  it('shutdown cancels every pending look', async () => {
    const w = world()
    await drop(w, 'ptz')
    w.deriver.dispose()
    expect(vi.getTimerCount()).toBe(0)
    const before = w.reads()
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.reads()).toBe(before)
    // And none is started after it.
    await drop(w, 'reboot')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a provider on a node the hub cannot name a connection for never confirms', async () => {
    const w = world()
    w.bound.delete('ptz')
    await w.deriver.onBindingsChanged(7, [
      { capName: 'ptz', addonId: OWNER, nodeId: 'agent-1/runner', connection: 'agent-1/runner#?' },
    ])
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(w.stored).toEqual(ALL)
  })

  it('a cap served again and withdrawn again before any read waits from the last withdrawal', async () => {
    const w = world()
    await drop(w, 'ptz')
    await after(20_000)
    w.deriver.capsServed(7, ['ptz'])
    await drop(w, 'ptz')
    await after(RETRACTION_CONFIRM_AFTER_MS - 1)
    expect(w.stored).toEqual(ALL)
    await after(1)
    expect(w.stored).not.toContain(DeviceFeature.PanTiltZoom)
  })

  describe('the operator switched a wrapper off', () => {
    const STORED = [...ALL, DeviceFeature.PtzAutotrack]
    const off = (listed = true): World => {
      const w = world(STORED)
      w.listed = listed
      w.switchedOff = ['ptz-autotrack']
      return w
    }

    it('removed at once when the owner was listing the device without the cap at that moment', async () => {
      const w = off()
      w.deriver.wrapperSwitchedOff(7, 'ptz-autotrack')
      await w.deriver.onBindingsChanged(7)
      expect(w.stored).toEqual(ALL)
    })

    it('read later from the stored row (a hub restart): removed at the second look, on the same connection', async () => {
      const w = off()
      await w.deriver.onBindingsChanged(7)
      expect(w.stored).toEqual(STORED)
      await after(RETRACTION_CONFIRM_AFTER_MS)
      expect(w.stored).toEqual(ALL)

      const restarted = off()
      await restarted.deriver.onBindingsChanged(7)
      restarted.connection = `${NODE}#2`
      await after(RETRACTION_CONFIRM_AFTER_MS)
      expect(restarted.stored).toEqual(STORED)
    })

    it('kept while the owner has not listed the device: unknown is not evidence', async () => {
      const w = off(false)
      w.deriver.wrapperSwitchedOff(7, 'ptz-autotrack')
      await w.deriver.onBindingsChanged(7)
      await after(RETRACTION_CONFIRM_AFTER_MS * 3)
      expect(w.stored).toEqual(STORED)
    })

    it('what was known on one connection is not used on the next', async () => {
      const w = off()
      w.deriver.wrapperSwitchedOff(7, 'ptz-autotrack')
      w.connection = `${NODE}#2`
      await w.deriver.onBindingsChanged(7)
      expect(w.stored).toEqual(STORED)
    })

    it('a settled device gets no second look when its bindings change', async () => {
      const w = off()
      w.stored = ALL
      await w.deriver.onBindingsChanged(7)
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('a wrapper bound through a companion goes with the companion once it is confirmed, never before', async () => {
    const w = world([DeviceFeature.TimedRun])
    w.bound.add('switch')
    w.unboundCompanionWrappers = [{ capName: 'timed-run', companions: ['switch'] }]
    await drop(w, 'switch')
    expect(w.stored).toContain(DeviceFeature.TimedRun)
    await after(RETRACTION_CONFIRM_AFTER_MS)
    expect(w.stored).not.toContain(DeviceFeature.TimedRun)

    const restarted = world([DeviceFeature.TimedRun])
    restarted.bound.add('switch')
    restarted.unboundCompanionWrappers = [{ capName: 'timed-run', companions: ['switch'] }]
    await drop(restarted, 'switch')
    restarted.connection = `${NODE}#2`
    await after(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(restarted.stored).toContain(DeviceFeature.TimedRun)
  })

  it('a kept feature is said once per device and cap, with the device tag, and again after it came back', async () => {
    const w = world()
    w.bound.delete('ptz')
    const keptLines = (): number =>
      vi
        .mocked(w.log.info)
        .mock.calls.filter(
          ([message]) =>
            message ===
            'stored feature kept — its capability is not bound and nothing retracted it',
        ).length
    await w.deriver.onBindingsChanged(7)
    await w.deriver.onBindingsChanged(7)
    expect(keptLines()).toBe(1)
    expect(w.log.info).toHaveBeenCalledWith(
      'stored feature kept — its capability is not bound and nothing retracted it',
      { tags: { deviceId: 7 }, meta: { feature: DeviceFeature.PanTiltZoom, capName: 'ptz' } },
    )
    await serve(w, 'ptz')
    w.bound.delete('ptz')
    await w.deriver.onBindingsChanged(7)
    expect(keptLines()).toBe(2)
  })
})

describe('retractionEvidence', () => {
  it('is the caps established as gone', () => {
    expect([...retractionEvidence(['ptz', 'ptz-autotrack'], [])]).toEqual(['ptz', 'ptz-autotrack'])
  })

  it('takes a companion-bound wrapper with a gone companion, through a chain, and never with one merely unbound', () => {
    const unboundCompanionWrappers = [
      { capName: 'second', companions: ['timed-run'] },
      { capName: 'timed-run', companions: ['switch', 'valve'] },
      { capName: 'other', companions: ['light'] },
    ]
    expect([...retractionEvidence(['switch'], unboundCompanionWrappers)].sort()).toEqual([
      'second',
      'switch',
      'timed-run',
    ])
    expect([...retractionEvidence([], unboundCompanionWrappers)]).toEqual([])
  })
})
