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
import { describe, expect, it } from 'vitest'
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
    await sweep(w)
    expect(await listed(w)).toEqual([])
    const { groups } = await w.h.provider.discoverAllProviders({})
    expect(groups.find((g) => g.addonId === HOUSE)?.candidates).toEqual([])
    const run = w.h.provider.adoptDevice({ addonId: HOUSE, candidate: old })
    expect(await refusalOf(run)).toBe('system.discovery-outdated')
    expect(w.house.handed).toEqual([])
    // The addon is updated: the same find returns by itself.
    w.house.tvs = [found('lamp', { integrationId: two })]
    await sweep(w)
    expect(await listed(w)).toMatchObject([{ target: { integrationId: two } }])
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
