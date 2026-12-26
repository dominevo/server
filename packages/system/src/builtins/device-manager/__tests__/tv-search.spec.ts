/**
 * The search for TVs (planning#1541) over the real proposal store: what is offered, what is not,
 * and what adding one answers.
 */
import {
  createRecordsAccess,
  type DeviceIdentifiers,
  DeviceType,
  type DiscoveryProposal,
  type FoundTv,
  type IScopedLogger,
  normaliseIdentifiers,
  type TvSearch,
  userError,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DiscoveryOffers } from '../discovery-offers.js'
import { DiscoveryProposalStore } from '../discovery-proposal-store.js'
import { deviceManagerRecordKinds } from '../record-kinds.js'
import type { TvProviderCensus, TvProviderState } from '../tv-providers.js'
import {
  type KnownTv,
  TV_SEARCH_DEADLINE_MS,
  TV_SEARCH_FRESH_MS,
  TvSearchService,
} from '../tv-search.js'

type Candidate = DiscoveryProposal['candidate']

const CAST = 'provider-cast'
const RENDER = 'provider-render'
const MAC = '02:00:5e:10:00:01'
const OTHER_MAC = '02:00:5e:10:00:02'
const HOST = '192.0.2.10'

const silent: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

function identity(mac: string | null, ip = HOST): DeviceIdentifiers {
  return normaliseIdentifiers({ mac, ip }).identifiers
}

function found(stableId: string, over: Partial<Candidate> = {}): Candidate {
  return {
    stableId,
    type: DeviceType.MediaPlayer,
    suggestedName: stableId,
    prefilledConfig: {},
    playsVideo: true,
    ...over,
  }
}

type Finds = () => Promise<readonly Candidate[]>

class World {
  clock = 1_000_000
  readonly finds = new Map<string, Finds>()
  readonly states = new Map<string, TvProviderState>()
  readonly known: KnownTv[] = []
  /** Devices of the hub no film can be played on. */
  readonly unplayable: KnownTv[] = []
  readonly adopted: string[] = []
  scanError: string | null = null
  complete = true
  adoptError: Error | null = null
  readonly searches: string[] = []

  private constructor(
    readonly store: DiscoveryProposalStore,
    readonly service: TvSearchService,
  ) {}

  static async open(): Promise<World> {
    const records = createRecordsAccess({
      owner: 'device-manager',
      transport: await transport(),
      secrets: null,
    })
    await records.declare(deviceManagerRecordKinds)
    // The service asks the world, which is made with the service: every read goes through `at`.
    const holder: { world: World | null } = { world: null }
    const at = (): World => {
      if (holder.world === null) throw new Error('the world is not open yet')
      return holder.world
    }
    const store = DiscoveryProposalStore.of(records, () => at().clock)
    const offers = new DiscoveryOffers({
      store,
      owners: { preview: async () => ({ kind: 'none' }) },
      devices: async () =>
        [...at().known, ...at().unplayable].map((device) => ({
          ...device,
          name: device.stableId,
          integrationId: null,
        })),
      identities: () => [...at().known, ...at().unplayable],
      integrations: async () => [],
      originStableIds: async () => new Set<string>(),
      logger: silent,
    })
    const service = new TvSearchService({
      store,
      orchestrator: {
        requireProvider: async (addonId) => ({
          getDiscoveryModes: async () => [{ kind: 'mdns', serviceType: '_tv._tcp' }],
          classifyDiscoveryHits: async () => {
            at().searches.push(addonId)
            return [...((await at().finds.get(addonId)?.()) ?? [])]
          },
          discoverDevices: async () => [],
        }),
        scanNetwork: async ({ requests }) => ({
          hits: requests.map(({ providerId }) => ({
            providerId,
            hit: { modeIndex: 0, host: HOST, port: 1 },
          })),
          subnetsScanned: [],
          errors: at().scanError === null ? [] : [{ mode: 'mdns', message: at().scanError ?? '' }],
          stats: { hostsProbed: 0, hits: 0, timeouts: 0, byMode: {} },
        }),
        originStableIds: async () => new Set<string>(),
        logger: silent,
      },
      providers: {
        census: async () => at().census(),
        stateOf: async (addonId) => at().states.get(addonId) ?? 'unanswered',
      },
      offered: async () => offers.proposals(await store.listReadable(), {}),
      knownTvs: async () => at().known,
      addonName: async (addonId) => `Name of ${addonId}`,
      adopt: async ({ addonId, candidate }) => {
        const { adoptError } = at()
        if (adoptError !== null) throw adoptError
        await new Promise((resolve) => setTimeout(resolve, 2))
        at().adopted.push(candidate.stableId)
        const deviceId = 40 + at().adopted.length
        at().known.push({ deviceId, addonId, stableId: candidate.stableId, identifiers: null })
        return { id: deviceId }
      },
      logger: silent,
      now: () => at().clock,
    })
    holder.world = new World(store, service)
    return holder.world
  }

  private census(): TvProviderCensus {
    const having = (state: TvProviderState): string[] =>
      [...this.states].filter(([, s]) => s === state).map(([id]) => id)
    return {
      ready: having('ready'),
      off: having('off'),
      unanswered: having('unanswered'),
      complete: this.complete,
    }
  }

  provider(addonId: string, ...tvs: readonly Candidate[]): void {
    this.states.set(addonId, 'ready')
    this.finds.set(addonId, async () => tvs)
  }

  async search(): Promise<TvSearch> {
    this.clock += 1_000
    await this.service.start()
    await this.service.settled()
    return this.service.read()
  }

  async offered(): Promise<readonly FoundTv[]> {
    const { found: list } = await this.search()
    if (list === null) throw new Error('no answer')
    return list
  }
}

async function transport() {
  const world = makeRecordsWorld()
  await world.provider.init()
  return world.transportFor('device-manager')
}

const ids = (list: readonly FoundTv[] | null): readonly string[] | null =>
  list === null ? null : list.map((tv) => tv.id)

afterEach(() => {
  vi.useRealTimers()
})

describe('a search', () => {
  it('has never run: no list, which is not an empty one', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    expect(await w.service.read()).toEqual({
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      providers: 'unknown',
      found: null,
      notSearched: [],
      switchedOff: [],
    })
  })

  it('is readable while it runs, and one that runs is not started twice', async () => {
    const w = await World.open()
    let release: () => void = () => undefined
    w.states.set(CAST, 'ready')
    w.finds.set(CAST, () => new Promise((resolve) => (release = () => resolve([found('a')]))))
    expect(await w.service.start()).toMatchObject({ state: 'searching', found: null })
    await vi.waitFor(() => expect(w.searches).toHaveLength(1))
    expect(await w.service.start()).toMatchObject({
      state: 'searching',
      finishedAt: null,
      providers: 'available',
    })
    release()
    await w.service.settled()
    expect(w.searches).toEqual([CAST])
    expect(await w.service.read()).toMatchObject({ state: 'finished', notSearched: [] })
  })

  it('finds a TV with what the sheet shows', async () => {
    const w = await World.open()
    w.provider(CAST, found('a', { suggestedName: 'Living room', model: 'TV 1' }))
    expect(await w.offered()).toEqual([
      {
        id: `${CAST}::a`,
        name: 'Living room',
        model: 'TV 1',
        addonId: CAST,
        addonName: `Name of ${CAST}`,
        playsVideo: true,
      },
    ])
  })

  it('that found nothing answers an empty list', async () => {
    const w = await World.open()
    w.provider(CAST)
    expect(await w.search()).toMatchObject({ state: 'finished', found: [], notSearched: [] })
  })

  it('whose network scan failed is failed, not empty', async () => {
    const w = await World.open()
    w.provider(CAST)
    w.scanError = 'no socket'
    expect(await w.search()).toMatchObject({
      state: 'failed',
      found: null,
      notSearched: [`Name of ${CAST}`],
    })
  })

  it('that one add-on could not do is finished, and names the add-on', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    w.provider(RENDER)
    w.finds.set(RENDER, async () => {
      throw new Error('gone')
    })
    const search = await w.search()
    expect(search).toMatchObject({ state: 'finished', notSearched: [`Name of ${RENDER}`] })
    expect(ids(search.found)).toEqual([`${CAST}::a`])
  })

  it('that failed keeps the last answer, until it is old', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    await w.search()
    w.finds.set(CAST, async () => {
      throw new Error('gone')
    })
    const failed = await w.search()
    expect(failed.state).toBe('failed')
    expect(ids(failed.found)).toEqual([`${CAST}::a`])
    w.clock += TV_SEARCH_FRESH_MS + 1
    expect(await w.search()).toMatchObject({ state: 'failed', found: null })
    w.clock += TV_SEARCH_FRESH_MS + 1
    expect(await w.service.read()).toMatchObject({ state: 'idle', found: null })
  })

  it('that never ends has failed', async () => {
    const w = await World.open()
    w.states.set(CAST, 'ready')
    w.finds.set(CAST, () => new Promise(() => undefined))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await w.service.start()
    await vi.advanceTimersByTimeAsync(TV_SEARCH_DEADLINE_MS)
    vi.useRealTimers()
    await w.service.settled()
    expect(await w.service.read()).toMatchObject({ state: 'failed', found: null })
  })
})

describe('what is offered', () => {
  it('not a TV that did not answer the last search', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'), found('b'))
    expect(await w.offered()).toHaveLength(2)
    w.provider(CAST, found('b'))
    expect(ids(await w.offered())).toEqual([`${CAST}::b`])
  })

  it('not what another add-on found meanwhile', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    await w.search()
    await w.store.observe('provider-other', [found('speaker')], w.store.mark())
    expect(ids((await w.service.read()).found)).toEqual([`${CAST}::a`])
  })

  it('not one that said it has no screen; one that did not say is, as not known', async () => {
    const w = await World.open()
    const { playsVideo: _, ...unsaid } = found('unsaid')
    w.provider(CAST, found('speaker', { playsVideo: false }), unsaid)
    expect(await w.offered()).toMatchObject([{ id: `${CAST}::unsaid`, playsVideo: null }])
  })

  it('not one the operator dismissed', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    await w.search()
    await w.store.dismiss(`${CAST}::a`)
    expect(await w.offered()).toEqual([])
  })

  it('one entry for a TV two add-ons found, the one that said it plays video', async () => {
    const w = await World.open()
    const { playsVideo: _, ...unsaid } = found('a', { identifiers: identity(MAC) })
    w.provider(CAST, unsaid)
    w.provider(RENDER, found('b', { identifiers: identity(MAC) }))
    expect(ids(await w.offered())).toEqual([`${RENDER}::b`])
  })

  describe('two renderers of one host, whose ids hold the same MAC', () => {
    const twins = [
      found('left', { identifiers: identity(MAC) }),
      found('right', { identifiers: identity(MAC) }),
    ]

    it('are both offered', async () => {
      const w = await World.open()
      w.provider(RENDER, ...twins)
      expect(ids(await w.offered())).toEqual([`${RENDER}::left`, `${RENDER}::right`])
    })

    it('the second is offered, and added as itself, once the first is a device', async () => {
      const w = await World.open()
      w.provider(RENDER, ...twins)
      await w.search()
      expect(await w.service.add(`${RENDER}::left`)).toMatchObject({ deviceId: 41 })
      expect(ids((await w.service.read()).found)).toEqual([`${RENDER}::right`])
      expect(await w.service.add(`${RENDER}::right`)).toEqual({
        ok: true,
        deviceId: 42,
        alreadyAdded: false,
      })
      expect(w.adopted).toEqual(['left', 'right'])
    })

    it('are not told apart by a find of another add-on, so all three stay', async () => {
      const w = await World.open()
      w.provider(RENDER, ...twins)
      w.provider(CAST, found('a', { identifiers: identity(MAC) }))
      expect(await w.offered()).toHaveLength(3)
      expect(await w.service.add(`${CAST}::a`)).toMatchObject({ alreadyAdded: false })
      expect(await w.offered()).toHaveLength(2)
      expect(await w.service.add(`${RENDER}::right`)).toMatchObject({ alreadyAdded: false })
    })
  })

  it('both when nothing proves they are one', async () => {
    const w = await World.open()
    w.provider(CAST, found('a', { identifiers: identity(MAC) }))
    for (const other of [identity(null), identity(OTHER_MAC), identity(MAC, '192.0.2.11')]) {
      w.provider(RENDER, found('b', { identifiers: other }))
      expect(await w.offered()).toHaveLength(2)
    }
  })

  it('not a TV that is a device already through the other add-on', async () => {
    const w = await World.open()
    w.known.push({ deviceId: 7, addonId: RENDER, stableId: 'b', identifiers: identity(MAC) })
    w.provider(CAST, found('a', { identifiers: identity(MAC) }))
    expect(await w.offered()).toEqual([])
  })

  it('not a TV another add-on added as something no film plays on: adding it is refused', async () => {
    const w = await World.open()
    w.unplayable.push({ deviceId: 7, addonId: RENDER, stableId: 'b', identifiers: identity(MAC) })
    w.provider(CAST, found('a', { identifiers: identity(MAC) }), found('free'))
    expect(ids(await w.offered())).toEqual([`${CAST}::free`])
  })

  it('not one whose device has told nothing yet, but whose find is the same TV', async () => {
    const w = await World.open()
    w.provider(CAST, found('a', { identifiers: identity(MAC) }))
    w.provider(RENDER, found('b', { identifiers: identity(MAC) }))
    await w.search()
    await w.service.add(`${RENDER}::b`)
    expect((await w.service.read()).found).toEqual([])
  })
})

describe('which add-ons look for TVs', () => {
  it.each([
    ['available', 'ready', true],
    ['off', 'off', true],
    ['unknown', 'unanswered', true],
    ['unknown', 'other', false],
    ['none', 'other', true],
  ] as const)('%s when the only one is %s (list read: %s)', async (answer, state, complete) => {
    const w = await World.open()
    w.states.set(CAST, state)
    w.complete = complete
    expect((await w.search()).providers).toBe(answer)
  })

  it('not knowing is a failed search; knowing there is none is not', async () => {
    const w = await World.open()
    w.states.set(CAST, 'unanswered')
    expect((await w.search()).state).toBe('failed')
    w.states.set(CAST, 'other')
    expect(await w.search()).toMatchObject({ state: 'finished', found: [] })
  })

  it('one switched off is named apart from one that failed; when all are, `providers` says it', async () => {
    const w = await World.open()
    w.provider(CAST)
    w.states.set(RENDER, 'off')
    expect(await w.search()).toMatchObject({
      state: 'finished',
      providers: 'available',
      found: [],
      notSearched: [],
      switchedOff: [`Name of ${RENDER}`],
    })
    w.states.set(CAST, 'off')
    expect(await w.search()).toMatchObject({ providers: 'off', notSearched: [], switchedOff: [] })
  })

  it('one that failed and one switched off are each in their own list', async () => {
    const w = await World.open()
    w.provider('provider-third', found('a'))
    w.states.set(CAST, 'ready')
    w.finds.set(CAST, async () => {
      throw new Error('offline')
    })
    w.states.set(RENDER, 'off')
    expect(await w.search()).toMatchObject({
      state: 'finished',
      notSearched: [`Name of ${CAST}`],
      switchedOff: [`Name of ${RENDER}`],
    })
  })

  it('one that has TVs and is silent is named, any other silent one is not', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    w.states.set(RENDER, 'unanswered')
    expect((await w.search()).notSearched).toEqual([])
    w.known.push({ deviceId: 7, addonId: RENDER, stableId: 'b', identifiers: null })
    expect((await w.search()).notSearched).toEqual([`Name of ${RENDER}`])
  })
})

describe('adding a found TV', () => {
  it('answers the device, and the same one when it is added again', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    await w.search()
    expect(await w.service.add(`${CAST}::a`)).toEqual({
      ok: true,
      deviceId: 41,
      alreadyAdded: false,
    })
    expect(await w.service.add(`${CAST}::a`)).toEqual({
      ok: true,
      deviceId: 41,
      alreadyAdded: true,
    })
    expect(w.adopted).toEqual(['a'])
  })

  it('twice at once, through two add-ons, makes one device', async () => {
    const w = await World.open()
    w.provider(CAST, found('a', { identifiers: identity(MAC) }))
    w.provider(RENDER, found('b', { identifiers: identity(MAC) }))
    await w.search()
    const both = await Promise.all([w.service.add(`${CAST}::a`), w.service.add(`${RENDER}::b`)])
    expect(both).toEqual([
      { ok: true, deviceId: 41, alreadyAdded: false },
      { ok: true, deviceId: 41, alreadyAdded: true },
    ])
    expect(w.adopted).toEqual(['a'])
  })

  it('refuses one nobody found, a speaker, and one whose add-on is not ready', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'), found('speaker', { playsVideo: false }))
    await w.search()
    const refusal = async (id: string): Promise<unknown> => w.service.add(id)
    expect(await refusal(`${CAST}::x`)).toEqual({ ok: false, reason: 'not-found' })
    expect(await refusal(`${CAST}::speaker`)).toEqual({ ok: false, reason: 'not-found' })
    w.states.set(CAST, 'off')
    expect(await refusal(`${CAST}::a`)).toEqual({ ok: false, reason: 'integration-off' })
    w.states.set(CAST, 'unanswered')
    expect(await refusal(`${CAST}::a`)).toEqual({ ok: false, reason: 'addon-unavailable' })
    expect(w.adopted).toEqual([])
  })

  it.each([
    ['system.device-owner-disabled', 'integration-off'],
    ['system.device-owner-unreadable', 'integration-unavailable'],
    ['system.device-owner-required', 'integration-unavailable'],
    ['system.device-owner-unknown', 'failed'],
  ] as const)('%s while adding is told as %s', async (code, reason) => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    await w.search()
    w.adoptError = userError(code, {}, 'refused')
    expect(await w.service.add(`${CAST}::a`)).toEqual({ ok: false, reason })
  })

  it('a refusal while adding answers a code, and the next add still runs', async () => {
    const w = await World.open()
    w.provider(CAST, found('a'))
    await w.search()
    w.adoptError = new Error('the addon broke')
    expect(await w.service.add(`${CAST}::a`)).toEqual({ ok: false, reason: 'failed' })
    w.adoptError = null
    expect(await w.service.add(`${CAST}::a`)).toMatchObject({ ok: true })
  })
})
