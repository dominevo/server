/**
 * What discovery offers (planning#1593): the global list and an integration's tab are judged by one
 * rule, and the doors that add a device refuse what the lists do not offer. Through the real device
 * manager over real rows.
 */
import {
  deviceAdoptionCapability,
  type DeviceIdentifiers,
  DeviceType,
  type DiscoveryProposal,
  normaliseIdentifiers,
  type OfferedProposal,
  readErrorI18n,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CONNECTION, DIRECT, makeOwnerWorld, type OwnerWorld } from './device-owner-world.js'

const CAST = 'provider-cast'
const HOUSE = 'provider-house'
const MAC = '02:00:5e:10:00:01'
const HOST = '192.0.2.10'

const refusalOf = async (run: Promise<unknown>): Promise<string | null> => {
  try {
    await run
    return null
  } catch (err) {
    return readErrorI18n(err)?.code ?? String(err)
  }
}

const identity = (mac: string | null = MAC, ip: string | null = HOST): DeviceIdentifiers =>
  normaliseIdentifiers({ mac, ip }).identifiers

type Candidate = DiscoveryProposal['candidate']

const found = (stableId: string, over: Partial<Candidate> = {}): Candidate => ({
  stableId,
  type: DeviceType.MediaPlayer,
  suggestedName: stableId,
  prefilledConfig: {},
  ...over,
})

async function world() {
  const w = await makeOwnerWorld({ [CAST]: 'Cast', [HOUSE]: 'House' })
  return { ...w, cast: w.addon(CAST, DIRECT), house: w.addon(HOUSE, CONNECTION) }
}

type World = Awaited<ReturnType<typeof world>>

const integration = async (w: OwnerWorld, addonId: string, name: string): Promise<string> =>
  (await w.integrations.createIntegration({ addonId, name })).id

const names = (list: readonly OfferedProposal[]): string[] =>
  list.map((p) => p.candidate.stableId).sort()

const listed = async (
  w: World,
  input: Parameters<World['h']['provider']['listDiscoveryProposals']>[0] = {},
): Promise<readonly OfferedProposal[]> =>
  (await w.h.provider.listDiscoveryProposals(input)).proposals

const sweep = (w: World) => w.h.provider.runDiscoverySweep({})

/** A device of another addon, which has said what it is. */
async function known(w: World, stableId: string, identifiers = identity()): Promise<number> {
  const id = await w.register(HOUSE, stableId)
  // The stamp the transport puts on an addon's call.
  const stamped = { deviceId: id, identifiers, callerAddonId: HOUSE }
  await w.h.provider.setIdentifiers(stamped)
  return id
}

describe('the global list and the tab of an integration', () => {
  it('a device owned through another integration of the addon is hidden in both', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    const other = await integration(w, CAST, 'Other')
    w.cast.tvs = [found('mine'), found('free')]
    await sweep(w)
    await w.adopt(CAST, 'mine', other)
    expect(names(await listed(w))).toEqual(['free'])
    expect(names(await listed(w, { integrationId: main }))).toEqual(['free'])
  })

  it('a dismissed one is hidden in both, and comes back in both when it is restored', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    w.cast.tvs = [found('a'), found('b')]
    await sweep(w)
    await w.h.provider.dismissDiscoveryProposal({ id: `${CAST}::a` })
    await sweep(w)
    for (const view of [{}, { integrationId: main }]) {
      expect(names(await listed(w, view))).toEqual(['b'])
      expect(names(await listed(w, { ...view, dismissed: true }))).toEqual(['a'])
    }
    const id = `${CAST}::a`
    expect(await w.h.provider.restoreDiscoveryProposal({ id })).toEqual({ restored: true })
    for (const view of [{}, { integrationId: main }]) {
      expect(names(await listed(w, view))).toEqual(['a', 'b'])
      expect(await listed(w, { ...view, dismissed: true })).toEqual([])
    }
    const gone = await w.h.provider.restoreDiscoveryProposal({ id: 'nobody::x' })
    expect(gone).toEqual({ restored: false })
  })

  it('a tab holds what goes to that integration, and nothing of another one or another addon', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    const one = await integration(w, HOUSE, 'One')
    const two = await integration(w, HOUSE, 'Two')
    w.cast.tvs = [found('tv')]
    w.house.tvs = [found('of-one', { integrationId: one }), found('of-two', { integrationId: two })]
    await sweep(w)
    expect(names(await listed(w))).toEqual(['of-one', 'of-two', 'tv'])
    expect(names(await listed(w, { integrationId: main }))).toEqual(['tv'])
    expect(names(await listed(w, { integrationId: one }))).toEqual(['of-one'])
    expect(names(await listed(w, { integrationId: two }))).toEqual(['of-two'])
  })

  it('a stable id another addon uses hides nothing', async () => {
    const w = await world()
    await w.register(HOUSE, 'same-id')
    w.cast.tvs = [found('same-id')]
    await sweep(w)
    expect(names(await listed(w))).toEqual(['same-id'])
  })
})

describe('where a proposal would go', () => {
  const targets = async (w: World) =>
    Object.fromEntries((await listed(w)).map((p) => [p.candidate.stableId, p.target]))

  it('to the integration there is, to one the hub makes, to a setup, or not known', async () => {
    const w = await world()
    w.cast.tvs = [found('tv'), found('gateway', { setupIntegration: true })]
    w.house.tvs = [found('behind-nothing')]
    await sweep(w)
    expect(await targets(w)).toEqual({
      tv: { kind: 'create', name: 'Cast' },
      gateway: { kind: 'setup' },
      'behind-nothing': { kind: 'undecided' },
    })
    // Asking made nothing.
    expect(await w.integrations.listIntegrations()).toEqual([])

    const main = await integration(w, CAST, 'Main')
    const target = { kind: 'integration', integrationId: main, name: 'Main', enabled: true }
    expect((await targets(w))['tv']).toEqual(target)
  })

  it('an integration that is off is shown as off, in both views, and nothing is added to it', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    await w.integrations.updateIntegration(main, { enabled: false })
    w.cast.tvs = [found('tv')]
    await sweep(w)
    const off = { kind: 'integration', integrationId: main, name: 'Main', enabled: false }
    expect(await listed(w)).toMatchObject([{ target: off }])
    expect(await listed(w, { integrationId: main })).toMatchObject([{ target: off }])
    expect(await refusalOf(w.adopt(CAST, 'tv'))).toBe('system.device-owner-disabled')
    // Naming it changes nothing.
    expect(await refusalOf(w.adopt(CAST, 'tv', main))).toBe('system.device-owner-disabled')
    expect(w.cast.handed).toEqual([])
  })

  it('a registry that cannot be read leaves the list, not decided', async () => {
    const w = await world()
    await integration(w, CAST, 'Main')
    w.cast.tvs = [found('tv')]
    await sweep(w)
    w.unreadable.current = true
    expect(await listed(w)).toMatchObject([{ target: { kind: 'undecided' } }])
  })
})

describe('a device another addon already added', () => {
  async function owned() {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    const home = await integration(w, HOUSE, 'My house')
    const deviceId = await known(w, 'television')
    await w.h.provider.setIntegrationId({ deviceId, integrationId: home })
    return { ...w, main, deviceId }
  }

  it('is shown as added, with its name and its integration, and is refused at the door', async () => {
    const w = await owned()
    w.cast.tvs = [found('tv', { identifiers: identity() }), found('other')]
    await sweep(w)
    const addedAs = { deviceId: w.deviceId, name: 'television', integration: 'My house' }
    for (const view of [{}, { integrationId: w.main }]) {
      const list = await listed(w, view)
      expect(Object.fromEntries(list.map((p) => [p.candidate.stableId, p.addedAs]))).toEqual({
        tv: addedAs,
        other: null,
      })
    }
    // By a caller that sends back less than it was shown, too.
    expect(await refusalOf(w.adopt(CAST, 'tv'))).toBe('system.device-already-added')
    expect(await refusalOf(w.adopt(CAST, 'tv', w.main))).toBe('system.device-already-added')
    expect(w.cast.handed).toEqual([])
    expect(await refusalOf(w.adopt(CAST, 'other'))).toBeNull()
  })

  it('a scan says the same of it, in the words an older caller reads too', async () => {
    const w = await owned()
    w.cast.tvs = [found('tv', { identifiers: identity() })]
    const { groups } = await w.h.provider.discoverAllProviders({})
    const [seen] = groups.find((g) => g.addonId === CAST)?.candidates ?? []
    expect(seen).toMatchObject({
      alreadyOnboarded: true,
      onboardedDeviceId: w.deviceId,
      onboardedName: 'television',
      addedAs: { name: 'television', integration: 'My house' },
    })
  })

  it.each([
    ['one strong key and another address', identity(MAC, '192.0.2.99')],
    ['the address alone', identity(null)],
    ['another device', identity('02:00:5e:10:00:02')],
  ])('%s does not prove it', async (_why, identifiers) => {
    const w = await owned()
    w.cast.tvs = [found('tv', { identifiers })]
    await sweep(w)
    expect(await listed(w)).toMatchObject([{ addedAs: null }])
    expect(await refusalOf(w.adopt(CAST, 'tv'))).toBeNull()
  })

  it('two finds of one addon that share an identity prove neither', async () => {
    const w = await owned()
    w.cast.tvs = [
      found('left', { identifiers: identity() }),
      found('right', { identifiers: identity() }),
    ]
    await sweep(w)
    expect((await listed(w)).map((p) => p.addedAs)).toEqual([null, null])
  })

  it('a gateway to set up is never "already added"', async () => {
    const w = await owned()
    w.cast.tvs = [found('gw', { setupIntegration: true, identifiers: identity() })]
    await sweep(w)
    expect(await listed(w)).toMatchObject([{ target: { kind: 'setup' }, addedAs: null }])
  })

  it('a device of the same addon is added again as it always was', async () => {
    const w = await owned()
    const first = await w.adopt(CAST, 'tv')
    w.cast.tvs = [found('tv', { identifiers: identity() })]
    await sweep(w)
    expect((await w.adopt(CAST, 'tv')).id).toBe(first.id)
  })
})

describe('a candidate found through an integration', () => {
  it('is added to that one, without naming it again', async () => {
    const w = await world()
    await integration(w, HOUSE, 'One')
    const two = await integration(w, HOUSE, 'Two')
    const candidate = found('lamp', { integrationId: two })
    const added = await w.h.provider.adoptDevice({ addonId: HOUSE, candidate })
    expect(await w.ownerOf(added.id)).toBe(two)
  })

  it('is not added to another one', async () => {
    const w = await world()
    const one = await integration(w, HOUSE, 'One')
    const two = await integration(w, HOUSE, 'Two')
    const candidate = found('lamp', { integrationId: two })
    const run = w.h.provider.adoptDevice({ addonId: HOUSE, candidate, integrationId: one })
    expect(await refusalOf(run)).toBe('system.discovery-other-integration')
    expect(w.house.handed).toEqual([])
  })

  it('is hidden once that integration is gone', async () => {
    const w = await world()
    const one = await integration(w, HOUSE, 'One')
    w.house.tvs = [found('lamp', { integrationId: one })]
    await sweep(w)
    await w.integrations.deleteIntegration(one)
    expect(await listed(w)).toEqual([])
  })

  it('named the old, untyped way is not offered and not added: never to a guessed integration', async () => {
    const w = await world()
    await integration(w, HOUSE, 'One')
    const two = await integration(w, HOUSE, 'Two')
    const old = found('lamp', { prefilledConfig: { integrationId: two } })
    w.house.tvs = [old]
    const { groups } = await w.h.provider.discoverAllProviders({})
    expect(groups.find((g) => g.addonId === HOUSE)?.candidates).toEqual([])
    const run = w.h.provider.adoptDevice({ addonId: HOUSE, candidate: old })
    expect(await refusalOf(run)).toBe('system.discovery-outdated')
    expect(w.house.handed).toEqual([])
  })

  it('stored the old way is offered in the tab it was found through, and added there', async () => {
    const w = await world()
    const one = await integration(w, HOUSE, 'One')
    const two = await integration(w, HOUSE, 'Two')
    w.house.tvs = [found('lamp', { prefilledConfig: { integrationId: two } })]
    await sweep(w)
    expect(await listed(w, { integrationId: one })).toEqual([])
    const [offer] = await listed(w, { integrationId: two })
    expect(offer).toMatchObject({ target: { integrationId: two } })
    if (offer === undefined) throw new Error('not offered')
    // An addon that is not updated yet still reads its own key.
    expect(offer.candidate.prefilledConfig).toEqual({ integrationId: two })
    const added = await w.h.provider.adoptDevice({ addonId: HOUSE, candidate: offer.candidate })
    expect(await w.ownerOf(added.id)).toBe(two)
  })
})

describe('inside an integration, when something cannot be read', () => {
  const both = async (w: World, integrationId: string) => ({
    list: names(await listed(w, { integrationId })),
    scan: (await w.h.provider.discoverProvider({ addonId: CAST, integrationId })).candidates,
  })

  it('the registry: what was found stays, not decided, and only another integration’s own is left out', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    w.cast.tvs = [found('tv'), found('elsewhere', { integrationId: 'another' })]
    await sweep(w)
    w.unreadable.current = true
    const { list, scan } = await both(w, main)
    expect(list).toEqual(['tv'])
    expect(scan).toMatchObject([{ stableId: 'tv', target: { kind: 'undecided' } }])
    expect(w.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('not known where a found device would go'),
      expect.objectContaining({ meta: { error: 'registry down' } }),
    )
  })

  it('what the addon says of its integrations: the tab does not need it', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    w.cast.tvs = [found('tv')]
    await sweep(w)
    w.cast.describing = async () => {
      throw new Error('addon down')
    }
    const { list, scan } = await both(w, main)
    expect(list).toEqual(['tv'])
    expect(scan).toMatchObject([{ stableId: 'tv', target: { integrationId: main } }])
    expect(await listed(w)).toMatchObject([{ target: { kind: 'undecided' } }])
  })
})

describe('an addon with several integrations', () => {
  it('a find of none of them is offered in every one that is on, and added to the one it is added from', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    const other = await integration(w, CAST, 'Other')
    const off = await integration(w, CAST, 'Off')
    await w.integrations.updateIntegration(off, { enabled: false })
    w.cast.tvs = [found('tv'), found('radio')]
    await sweep(w)
    const target = async (integrationId?: string) =>
      (await listed(w, integrationId === undefined ? {} : { integrationId })).map((p) => p.target)
    expect(await target(main)).toMatchObject([{ integrationId: main }, { integrationId: main }])
    expect(await target(other)).toMatchObject([{ integrationId: other }, { integrationId: other }])
    expect(await target(off)).toEqual([])
    // Outside any of them: the default one.
    expect(await target()).toMatchObject([{ integrationId: main }, { integrationId: main }])
    expect(await w.ownerOf((await w.adopt(CAST, 'tv', other)).id)).toBe(other)
    expect(await w.ownerOf((await w.adopt(CAST, 'radio')).id)).toBe(main)
  })
})

describe('an addon that does not answer', () => {
  it('delays one list, and no other while that answer is missing', async () => {
    const w = await world()
    w.cast.tvs = [found('tv')]
    await sweep(w)
    let asked = 0
    w.cast.describing = () => {
      asked += 1
      return new Promise(() => {})
    }
    vi.useFakeTimers()
    try {
      const first = listed(w)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await first).toMatchObject([{ target: { kind: 'undecided' } }])
      expect(await listed(w)).toMatchObject([{ target: { kind: 'undecided' } }])
      expect(asked).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  }, 2_000)
})

describe('two addons adding one device', () => {
  const candidate = (stableId: string, over: Partial<Candidate> = {}) =>
    found(stableId, { identifiers: identity(), ...over })
  const add = (w: World, addonId: string, stableId: string) =>
    w.h.provider.adoptDevice({ addonId, candidate: candidate(stableId) })

  async function both() {
    const w = await world()
    await integration(w, CAST, 'Main')
    await integration(w, HOUSE, 'My house')
    return w
  }

  it('at the same time: one is added, the other is refused', async () => {
    const w = await both()
    w.cast.onCreate = () => new Promise((resolve) => setTimeout(resolve, 20))
    const answers = await Promise.all([
      refusalOf(add(w, CAST, 'tv')),
      refusalOf(add(w, HOUSE, 'lamp')),
    ])
    expect([...answers].sort()).toEqual(['system.device-already-added', null].sort())
    expect(await w.deviceIds()).toHaveLength(1)
  })

  it('one after the other, before the first has said what it is', async () => {
    const w = await both()
    const first = await add(w, CAST, 'tv')
    w.house.tvs = [candidate('lamp')]
    await sweep(w)
    expect(await listed(w)).toMatchObject([{ addedAs: { deviceId: first.id } }])
    expect(await refusalOf(add(w, HOUSE, 'lamp'))).toBe('system.device-already-added')
  })

  it('what the device says of itself takes over', async () => {
    const w = await both()
    const { id } = await add(w, CAST, 'tv')
    const other = identity('02:00:5e:10:00:02')
    const stamped = { deviceId: id, identifiers: other, callerAddonId: CAST }
    await w.h.provider.setIdentifiers(stamped)
    expect(await refusalOf(add(w, HOUSE, 'lamp'))).toBeNull()
  })

  it.each([
    ['its address only', { ip: HOST }],
    ['a serial number only', { serial: { manufacturer: 'acme', serial: 'SN1' } }],
  ])('what was read of it stays beside %s, until it says its MAC', async (_what, declared) => {
    const w = await both()
    const { id } = await add(w, CAST, 'tv')
    const { identifiers } = normaliseIdentifiers(declared)
    const stamped = { deviceId: id, identifiers, callerAddonId: CAST }
    await w.h.provider.setIdentifiers(stamped)
    expect(await refusalOf(add(w, HOUSE, 'lamp'))).toBe('system.device-already-added')
  })

  it('one that could not be added is in nobody’s way', async () => {
    const w = await both()
    w.cast.onCreate = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      throw new Error('wrong password')
    }
    const [failed, waited] = await Promise.all([
      refusalOf(add(w, CAST, 'tv')),
      refusalOf(add(w, HOUSE, 'lamp')),
    ])
    expect(failed).toContain('wrong password')
    expect(waited).toBeNull()
  })

  it('one that was removed is in nobody’s way', async () => {
    const w = await both()
    const { id } = await add(w, CAST, 'tv')
    await w.h.provider.remove({ deviceId: id })
    expect(await refusalOf(add(w, HOUSE, 'lamp'))).toBeNull()
  })

  it('an unrelated device does not wait', async () => {
    const w = await both()
    let finish = (): void => {}
    w.cast.onCreate = () => new Promise((resolve) => (finish = resolve))
    const slow = add(w, CAST, 'tv')
    const other = found('other', { identifiers: identity('02:00:5e:10:00:02', '192.0.2.11') })
    await w.h.provider.adoptDevice({ addonId: HOUSE, candidate: other })
    finish()
    expect(await refusalOf(slow)).toBeNull()
  })

  it('a wait for one that does not finish ends, and says so', async () => {
    const w = await both()
    w.cast.onCreate = () => new Promise(() => {})
    void add(w, CAST, 'tv')
    await vi.waitFor(() => expect(w.cast.handed).toHaveLength(1))
    vi.useFakeTimers()
    try {
      const second = refusalOf(add(w, HOUSE, 'lamp'))
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await second).toBe('system.device-being-added')
      expect(w.house.handed).toEqual([])
      // An add that never ends does not hold its device for good.
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      const third = refusalOf(add(w, HOUSE, 'lamp'))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await third).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  }, 3_000)
})

describe('an addon that stores its device under another id than it found it', () => {
  async function added() {
    const w = await world()
    await integration(w, CAST, 'Main')
    const home = await integration(w, HOUSE, 'My house')
    w.cast.storesAs = () => 'mac-1'
    w.cast.tvs = [found('host-1', { identifiers: identity() })]
    await sweep(w)
    const { id } = await w.h.provider.adoptDevice({
      addonId: CAST,
      candidate: found('host-1', { identifiers: identity() }),
    })
    const stamped = { deviceId: id, identifiers: identity(), callerAddonId: CAST }
    await w.h.provider.setIdentifiers(stamped)
    return { ...w, home, id }
  }
  const lamp = found('lamp', { identifiers: identity() })

  it('the find is that device: not offered again, and another addon is refused', async () => {
    const w = await added()
    expect(await listed(w)).toEqual([])
    const run = w.h.provider.adoptDevice({ addonId: HOUSE, candidate: lamp })
    expect(await refusalOf(run)).toBe('system.device-already-added')
  })

  it('an add that ends while another one is still reading is seen by it', async () => {
    const w = await world()
    await integration(w, CAST, 'Main')
    await integration(w, HOUSE, 'My house')
    const camera = found('host-1', { identifiers: identity() })
    w.cast.storesAs = () => 'mac-1'
    w.cast.tvs = [camera]
    await sweep(w)
    let finishAdd = (): void => {}
    w.cast.onCreate = () => new Promise((resolve) => (finishAdd = resolve))
    const first = w.h.provider.adoptDevice({ addonId: CAST, candidate: camera })
    await vi.waitFor(() => expect(w.cast.handed).toHaveLength(1))

    let finishRead = (): void => {}
    const reading = vi
      .spyOn(w.integrations, 'listIntegrations')
      .mockImplementationOnce(() => new Promise((resolve) => (finishRead = () => resolve([]))))
    const second = refusalOf(w.h.provider.adoptDevice({ addonId: HOUSE, candidate: lamp }))
    await vi.waitFor(() => expect(reading).toHaveBeenCalled())
    finishAdd()
    await first
    finishRead()
    expect(await second).toBe('system.device-already-added')
  })

  it('a device added in another way is linked by the next sweep, when the addon names it', async () => {
    const w = await world()
    await integration(w, HOUSE, 'My house')
    w.cast.tvs = [found('host-1', { identifiers: identity() })]
    await sweep(w)
    const id = await w.register(CAST, 'mac-1')
    const stamped = { deviceId: id, identifiers: identity(), callerAddonId: CAST }
    await w.h.provider.setIdentifiers(stamped)
    w.cast.tvs = [
      found('host-1', { identifiers: identity(), alreadyOnboarded: true, onboardedDeviceId: id }),
    ]
    await sweep(w)
    expect(await listed(w)).toEqual([])
    const run = w.h.provider.adoptDevice({ addonId: HOUSE, candidate: lamp })
    expect(await refusalOf(run)).toBe('system.device-already-added')
  })

  it.each([
    ['stored before', true],
    ['never stored', false],
  ])('added while a sweep runs, the find (%s) stays that device', async (_what, storedBefore) => {
    const w = await world()
    await integration(w, CAST, 'Main')
    await integration(w, HOUSE, 'My house')
    const camera = found('host-1', { identifiers: identity() })
    w.cast.storesAs = () => 'mac-1'
    w.cast.tvs = [camera]
    if (storedBefore) await sweep(w)
    let finishLook = (): void => {}
    w.cast.onDiscover = () => new Promise((resolve) => (finishLook = resolve))
    const looking = vi.spyOn(w.cast, 'onDiscover')
    const running = sweep(w)
    await vi.waitFor(() => expect(looking).toHaveBeenCalled())
    await w.h.provider.adoptDevice({ addonId: CAST, candidate: camera })
    finishLook()
    await running
    expect(await listed(w)).toEqual([])
    const run = w.h.provider.adoptDevice({ addonId: HOUSE, candidate: lamp })
    expect(await refusalOf(run)).toBe('system.device-already-added')
  })

  it.each([
    ['the same find, which its addon no longer names', identity()],
    ['another MAC', identity('02:00:5e:10:00:09')],
    [
      'another serial number',
      normaliseIdentifiers({ serial: { manufacturer: 'acme', serial: 'B' }, ip: HOST }).identifiers,
    ],
    ['the address only', identity(null)],
  ])('the next sweep has the last word: %s is offered', async (_what, identifiers) => {
    const w = await added()
    w.cast.tvs = [found('host-1', { identifiers })]
    await sweep(w)
    expect(names(await listed(w))).toEqual(['host-1'])
  })

  it('its own addon may add it again, whoever else has it', async () => {
    const w = await added()
    const again = found('host-1', { identifiers: identity() })
    await known(w, 'television')
    const run = w.h.provider.adoptDevice({ addonId: CAST, candidate: again })
    expect((await run).id).toBe(w.id)
  })

  it('another device seen at its old address is not taken for it', async () => {
    const w = await added()
    w.cast.tvs = [found('host-1', { identifiers: identity('02:00:5e:10:00:09') })]
    const { candidates } = await w.h.provider.discoverProvider({ addonId: CAST })
    expect(candidates).toMatchObject([{ stableId: 'host-1', addedAs: null }])
    expect(candidates[0]?.alreadyOnboarded).toBeUndefined()
  })

  it('is offered again, as not added, once the device is removed', async () => {
    const w = await added()
    await w.h.provider.remove({ deviceId: w.id })
    const [offer] = await listed(w)
    expect(offer).toMatchObject({ candidate: { stableId: 'host-1' }, addedAs: null })
    expect(offer?.candidate.alreadyOnboarded).toBeUndefined()
    expect(offer?.candidate.onboardedDeviceId).toBeUndefined()
  })
})

describe('what the door does not refuse', () => {
  it('a dismissed device: the operator can still add it by name', async () => {
    const w = await world()
    await integration(w, CAST, 'Main')
    w.cast.tvs = [found('tv')]
    await sweep(w)
    await w.h.provider.dismissDiscoveryProposal({ id: `${CAST}::tv` })
    expect(await refusalOf(w.adopt(CAST, 'tv'))).toBeNull()
  })
})

describe('a scan inside an integration', () => {
  it('leaves out what was dismissed and what another integration found', async () => {
    const w = await world()
    const one = await integration(w, HOUSE, 'One')
    const two = await integration(w, HOUSE, 'Two')
    w.house.tvs = [
      found('of-one', { integrationId: one }),
      found('of-two', { integrationId: two }),
      found('unwanted', { integrationId: one }),
    ]
    await sweep(w)
    await w.h.provider.dismissDiscoveryProposal({ id: `${HOUSE}::unwanted` })
    const scan = async (integrationId?: string) =>
      (
        await w.h.provider.discoverProvider({
          addonId: HOUSE,
          ...(integrationId === undefined ? {} : { integrationId }),
        })
      ).candidates.map((c) => c.stableId)
    expect(await scan(one)).toEqual(['of-one'])
    expect(await scan()).toEqual(['of-one', 'of-two'])
  })

  it('keeps a device the addon already has, marked', async () => {
    const w = await world()
    const main = await integration(w, CAST, 'Main')
    const { id } = await w.adopt(CAST, 'tv')
    w.cast.tvs = [found('tv')]
    const scan = { addonId: CAST, integrationId: main }
    const { candidates } = await w.h.provider.discoverProvider(scan)
    expect(candidates).toMatchObject([
      { stableId: 'tv', alreadyOnboarded: true, onboardedDeviceId: id, addedAs: null },
    ])
  })
})

describe('adopting through an account that is switched off', () => {
  it('is refused before the addon is asked', async () => {
    const w = await world()
    const calls: string[] = []
    w.registry.declareCapability(deviceAdoptionCapability)
    w.registry.registerProvider('device-adoption', HOUSE, {
      adopt: async (input: { childNativeIds: readonly string[] }) => {
        calls.push(...input.childNativeIds)
        return { adopted: [] }
      },
    })
    const account = await integration(w, HOUSE, 'Account')
    await w.integrations.updateIntegration(account, { enabled: false })
    const run = w.h.provider.adoptionAdopt({
      addonId: HOUSE,
      integrationId: account,
      childNativeIds: ['a'],
    })
    expect(await refusalOf(run)).toBe('system.device-owner-disabled')
    expect(calls).toEqual([])
  })
})
