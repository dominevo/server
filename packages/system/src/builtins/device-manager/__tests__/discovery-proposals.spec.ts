import {
  createRecordsAccess,
  DeviceType,
  type DiscoveryMode,
  type DiscoveryObservation,
  type IScopedLogger,
  type LogExtras,
  type RecordsAccess,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { parseSsdpPacket } from '../../local-network/passive/passive-packets.js'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DiscoveryOffers } from '../discovery-offers.js'
import type { DiscoveryProvider } from '../discovery-orchestrator.js'
import { DiscoveryProposalService, hitsForObservation } from '../discovery-proposal-service.js'
import { DiscoveryProposalStore } from '../discovery-proposal-store.js'
import { deviceManagerRecordKinds } from '../record-kinds.js'

class QuietLogger implements IScopedLogger {
  info = vi.fn<(message: string, extras?: LogExtras) => void>()
  warn = vi.fn<(message: string, extras?: LogExtras) => void>()
  debug(): void {}
  error(): void {}
  child(): IScopedLogger {
    return this
  }
  withTags(): IScopedLogger {
    return this
  }
}

function candidate(stableId: string) {
  return { stableId, type: DeviceType.Container, suggestedName: stableId, prefilledConfig: {} }
}

const mdnsMode: DiscoveryMode = { kind: 'mdns', serviceType: '_esphomelib._tcp' }

const sighting: DiscoveryObservation = {
  kind: 'mdns',
  serviceType: '_esphomelib._tcp',
  instance: 'kitchen',
  host: 'kitchen.local',
  address: '192.0.2.10',
  port: 6053,
  txt: {},
}

function provider(): DiscoveryProvider {
  return {
    getDiscoveryModes: async () => [mdnsMode],
    classifyDiscoveryHits: async ({ hits }) => hits.map((h) => candidate(`esp-${h.host}`)),
    discoverDevices: async () => [candidate('swept-device')],
  }
}

interface Owned {
  /** Stable ids of the devices of `provider-esphome`. */
  readonly devices?: readonly string[]
  /** Candidates that became an integration. */
  readonly origins?: readonly string[]
}

function offersOf(
  store: DiscoveryProposalStore,
  { devices = [], origins = [] }: Owned = {},
): DiscoveryOffers {
  return new DiscoveryOffers({
    store,
    owners: { preview: async () => ({ kind: 'none' }) },
    devices: async () =>
      devices.map((stableId, i) => ({
        deviceId: i + 1,
        addonId: 'provider-esphome',
        stableId,
        name: stableId,
        integrationId: null,
      })),
    identities: () => [],
    integrations: async () => [],
    originStableIds: async () => new Set(origins),
    logger: new QuietLogger(),
  })
}

const visible = async (store: DiscoveryProposalStore, owned: Owned = {}) =>
  offersOf(store, owned).proposals(await store.listReadable(), {})

async function openWorld() {
  const world = makeRecordsWorld()
  await world.provider.init()
  const open = async (): Promise<RecordsAccess> => {
    const records = createRecordsAccess({
      owner: 'device-manager',
      transport: world.transportFor('device-manager'),
      secrets: null,
    })
    await records.declare(deviceManagerRecordKinds)
    return records
  }
  return { open, transport: world.transportFor('device-manager') }
}

function service(
  store: DiscoveryProposalStore,
  served: DiscoveryProvider = provider(),
  logger: QuietLogger = new QuietLogger(),
) {
  return new DiscoveryProposalService({
    store,
    orchestrator: {
      requireProvider: async () => served,
      scanNetwork: async () => ({
        hits: [],
        subnetsScanned: [],
        errors: [],
        stats: { hostsProbed: 0, hits: 0, timeouts: 0, byMode: {} },
      }),
      originStableIds: async () => new Set(),
      logger,
    },
    providerIds: async () => ['provider-esphome'],
    requireProvider: async () => served,
    offers: offersOf(store),
    logger,
  })
}

/** What a renderer says on the wire, as an announcement and as the answer to a search. */
const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer'
const announcement = (version: number, nts = 'ssdp:alive'): Buffer =>
  Buffer.from(
    `NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nLOCATION: http://192.0.2.60:9000/d.xml\r\nNT: ${RENDERER}:${version}\r\nNTS: ${nts}\r\nUSN: uuid:tv::${RENDERER}:${version}\r\n\r\n`,
  )

describe('an SSDP sighting', () => {
  const modes: DiscoveryMode[] = [1, 2, 3].map((v) => ({
    kind: 'ssdp',
    searchTarget: `${RENDERER}:${v}`,
  }))
  const byLocation: DiscoveryProvider = {
    getDiscoveryModes: async () => modes,
    classifyDiscoveryHits: async ({ hits }) =>
      hits.map((h) => candidate(h.http?.headers['location'] ?? 'no location')),
    discoverDevices: async () => [],
  }

  it('reaches the provider with its headers from an announcement of any version it declares', async () => {
    const { open } = await openWorld()
    for (const version of [1, 2, 3]) {
      const heard = parseSsdpPacket(announcement(version), '192.0.2.60')
      if (heard === null) throw new Error('the announcement was not read')
      const [hit] = hitsForObservation(modes, heard)
      expect(hit).toMatchObject({ modeIndex: version - 1, host: '192.0.2.60' })
    }
    const store = DiscoveryProposalStore.of(await open())
    const svc = service(store, byLocation)
    const heard = [1, 2].map((v) => parseSsdpPacket(announcement(v), '192.0.2.60'))
    await svc.reportObservations(heard.filter((o) => o !== null))
    const shown = await visible(store)
    expect(shown.map((p) => p.candidate.stableId)).toEqual(['http://192.0.2.60:9000/d.xml'])
  })

  it('a goodbye never becomes a proposal', () => {
    expect(parseSsdpPacket(announcement(1, 'ssdp:byebye'), '192.0.2.60')).toBeNull()
  })
})

describe('an mDNS sighting without an address', () => {
  const unaddressed: DiscoveryObservation = { ...sighting, address: null }

  it('is no hit: its .local name is never handed over as the host', () => {
    expect(hitsForObservation([mdnsMode], unaddressed)).toEqual([])
  })

  it.each([
    ['first', [unaddressed, sighting]],
    ['last', [sighting, unaddressed]],
  ])('heard %s next to one with the address: the address wins', async (_order, heard) => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    await service(store).reportObservations(heard)
    const shown = await visible(store)
    expect(shown.map((p) => p.candidate.stableId)).toEqual(['esp-192.0.2.10'])
  })
})

describe('discovery proposals', () => {
  it('a read of everything holds the hidden ones too, and uses up no report', async () => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    await store.observe('provider-esphome', [candidate('esp-1'), candidate('esp-2')], store.mark())
    await store.dismiss('provider-esphome::esp-1')
    expect((await store.listReadable()).map((p) => p.dismissed).sort()).toEqual([false, true])
    expect(await visible(store)).toHaveLength(1)
  })

  it('a proposal persists and survives a restart on the real store', async () => {
    const { open } = await openWorld()
    const first = DiscoveryProposalStore.of(await open(), () => 1_000)
    await first.observe('provider-esphome', [candidate('esp-1')], first.mark())

    // A restart: a brand new access and store over the same database.
    const afterRestart = DiscoveryProposalStore.of(await open(), () => 2_000)
    const list = await visible(afterRestart)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      addonId: 'provider-esphome',
      firstSeenAt: 1_000,
      lastSeenAt: 1_000,
      dismissed: false,
    })
  })

  it('re-seeing keeps the first-seen time and moves the last-seen time', async () => {
    const { open } = await openWorld()
    let now = 1_000
    const store = DiscoveryProposalStore.of(await open(), () => now)
    expect(await store.observe('provider-esphome', [candidate('esp-1')], store.mark())).toBe(1)
    now = 5_000
    expect(await store.observe('provider-esphome', [candidate('esp-1')], store.mark())).toBe(0)
    const [only] = await visible(store)
    expect(only).toMatchObject({ firstSeenAt: 1_000, lastSeenAt: 5_000 })
  })

  it('a dismissed proposal stays dismissed when the device is seen again', async () => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    await store.observe('provider-esphome', [candidate('esp-1')], store.mark())
    const [shown] = await visible(store)
    expect(shown).toBeDefined()
    expect(await store.dismiss(shown?.id ?? '')).toBe(true)

    await store.observe('provider-esphome', [candidate('esp-1')], store.mark())
    expect(await visible(store)).toHaveLength(0)

    // ...and it is still dismissed after a restart.
    const reopened = DiscoveryProposalStore.of(await open())
    await reopened.observe('provider-esphome', [candidate('esp-1')], reopened.mark())
    expect(await visible(reopened)).toHaveLength(0)
  })

  it('an adopted device, or an integration we own, is not shown', async () => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    await store.observe(
      'provider-esphome',
      [candidate('adopted'), candidate('integration'), candidate('fresh')],
      store.mark(),
    )
    const shown = await visible(store, { devices: ['adopted'], origins: ['integration'] })
    expect(shown.map((p) => p.candidate.stableId)).toEqual(['fresh'])
  })

  it('a candidate the provider says it already owns is never proposed', async () => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    const created = await store.observe(
      'provider-esphome',
      [{ ...candidate('owned'), alreadyOnboarded: true }],
      store.mark(),
    )
    expect(created).toBe(0)
    expect(await visible(store)).toHaveLength(0)
  })

  it('a passive sighting reaches the provider whose declared mode matches, and no other', async () => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    const svc = service(store)
    expect(await svc.reportObservations([sighting])).toEqual({ proposed: 1 })
    expect((await svc.list()).map((p) => p.candidate.stableId)).toEqual(['esp-192.0.2.10'])

    const other: DiscoveryObservation = { ...sighting, serviceType: '_hap._tcp' }
    expect(await svc.reportObservations([other])).toEqual({ proposed: 0 })
  })

  it('a sweep records the providers candidates as proposals', async () => {
    const { open } = await openWorld()
    const legacy: DiscoveryProvider = { ...provider(), getDiscoveryModes: async () => [] }
    const svc = service(DiscoveryProposalStore.of(await open()), legacy)
    expect(await svc.runSweep()).toEqual({ providers: 1, proposed: 1 })
    expect((await svc.list()).map((p) => p.candidate.stableId)).toEqual(['swept-device'])
  })

  it('a proposal stored under a device type that no longer exists is not offered until the device is seen again', async () => {
    const { open, transport } = await openWorld()
    const records = await open()
    // Rows written by an older build: the read path does not re-validate, so a
    // retired type reached the adopt call and failed its input schema.
    const stale = (stableId: string, type: string) =>
      transport.put({
        kind: 'discovery-proposals',
        record: {
          id: `provider-esphome::${stableId}`,
          at: 1_000,
          data: {
            addonId: 'provider-esphome',
            candidate: { stableId, type, suggestedName: stableId, prefilledConfig: {} },
            firstSeenAt: 1_000,
            lastSeenAt: 1_000,
            dismissed: false,
          },
        },
      })
    await stale('esphome:fan', 'hub')
    await stale('esphome:valve', 'thermostat')
    const logger = new QuietLogger()
    const store = DiscoveryProposalStore.of(records, () => 2_000)
    const svc = service(store, provider(), logger)

    const listed = await svc.list()
    expect(listed.map((p) => [p.candidate.stableId, p.candidate.type])).toEqual([
      ['esphome:valve', DeviceType.Climate],
    ])
    // The UI polls the list: the unreadable row is named once, not on every read.
    await svc.list()
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('not offered'),
      expect.objectContaining({
        meta: expect.objectContaining({ proposalId: 'provider-esphome::esphome:fan' }),
      }),
    )

    // Seen again: the provider writes a live candidate and the proposal returns.
    await store.observe('provider-esphome', [candidate('esphome:fan')], store.mark())
    expect((await svc.list()).map((p) => [p.candidate.stableId, p.candidate.type])).toEqual([
      ['esphome:valve', DeviceType.Climate],
      ['esphome:fan', DeviceType.Container],
    ])
  })

  it('a link that is written late does not undo what a later sweep found', async () => {
    const { open } = await openWorld()
    const store = DiscoveryProposalStore.of(await open())
    const sweeps = service(store)
    await sweeps.reportObservations([sighting])
    const addonId = 'provider-esphome'
    const linking = vi.spyOn(store, 'linkTo').mockRejectedValueOnce(new Error('store down'))
    const offers = offersOf(store)
    const find = { addonId, candidate: candidate('esp-192.0.2.10') }
    await offers.adding(find, undefined, async () => ({ device: { id: 7 } }))
    await sweeps.reportObservations([sighting])
    await offers.scanned(addonId, [])
    expect(linking).toHaveBeenCalledTimes(2)
    const stored = await store.listReadable()
    expect(stored.map((p) => p.candidate.onboardedDeviceId)).toEqual([undefined])
  })

  it('hitsForObservation honours the instance pattern', () => {
    const modes: DiscoveryMode[] = [{ ...mdnsMode, instancePattern: '^bedroom' }]
    expect(hitsForObservation(modes, sighting)).toHaveLength(0)
    expect(hitsForObservation(modes, { ...sighting, instance: 'Bedroom-2' })).toHaveLength(1)
  })
})
