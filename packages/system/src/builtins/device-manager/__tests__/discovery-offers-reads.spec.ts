/**
 * The door that adds a found device (D1268) when what it reads or writes fails: over fakes, because
 * the failures are the subject.
 */
import {
  DeviceType,
  type DiscoveryProposal,
  type LogExtras,
  normaliseIdentifiers,
  readErrorI18n,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DiscoveryOffers, type HubDevice } from '../discovery-offers.js'
import type { DeclaredDevice } from '../same-device.js'

const CAST = 'provider-cast'
const HOUSE = 'provider-house'
const DEVICE = 7

const { identifiers } = normaliseIdentifiers({ mac: '02:00:5e:10:00:01', ip: '192.0.2.10' })

const find = (addonId: string, stableId: string) => ({
  addonId,
  candidate: {
    stableId,
    type: DeviceType.Camera,
    suggestedName: stableId,
    prefilledConfig: {},
    identifiers,
  },
})

const logger = () => {
  const made = {
    info: vi.fn<(message: string, extras?: LogExtras) => void>(),
    warn: vi.fn<(message: string, extras?: LogExtras) => void>(),
    debug: vi.fn(),
    error: vi.fn(),
    child: () => made,
    withTags: () => made,
  }
  return made
}

interface Hub {
  readonly devices: () => Promise<readonly HubDevice[]>
  readonly identities?: readonly DeclaredDevice[] | null
  readonly stored?: () => readonly DiscoveryProposal[]
  readonly linkTo?: (addonId: string, stableId: string, deviceId: number) => Promise<void>
}

const offersOf = ({ devices, identities = null, stored, linkTo }: Hub): DiscoveryOffers =>
  new DiscoveryOffers({
    store: {
      listReadable: async () => stored?.() ?? [],
      linkTo: linkTo ?? (async () => {}),
      mark: () => 1,
    },
    owners: { preview: async () => ({ kind: 'none' }) },
    devices,
    identities: () => identities,
    integrations: async () => [],
    originStableIds: async () => new Set<string>(),
    logger: logger(),
  })

const down = async (): Promise<never> => {
  throw new Error('store down')
}

/** The code of the refusal; null when the device was added. */
async function add(offers: DiscoveryOffers, addonId: string, stableId: string, id = DEVICE) {
  try {
    await offers.adding(find(addonId, stableId), undefined, async () => ({ device: { id } }))
    return null
  } catch (err) {
    return readErrorI18n(err)?.code ?? String(err)
  }
}

describe('the devices cannot be read', () => {
  const declared = (addonId: string, stableId: string): DeclaredDevice => ({
    deviceId: DEVICE,
    addonId,
    stableId,
    identifiers,
  })

  it('what is known to be another addon’s is not added: try again', async () => {
    const offers = offersOf({ devices: down, identities: [declared(HOUSE, 'lamp')] })
    expect(await add(offers, CAST, 'tv')).toBe('system.discovery-devices-unread')
  })

  it('with nothing to prove it, it is added', async () => {
    expect(await add(offersOf({ devices: down }), CAST, 'tv')).toBeNull()
  })

  it('its own device is added again, whoever else has it', async () => {
    const other = { ...declared(HOUSE, 'lamp'), deviceId: 8 }
    const offers = offersOf({ devices: down, identities: [declared(CAST, 'tv'), other] })
    expect(await add(offers, CAST, 'tv')).toBeNull()
  })

  it('read, and the device is not there: what the index still holds refuses nothing', async () => {
    const offers = offersOf({ devices: async () => [], identities: [declared(HOUSE, 'lamp')] })
    expect(await add(offers, CAST, 'tv')).toBeNull()
  })
})

describe('the link of a stored find to its device cannot be written', () => {
  it('is written before the next add is judged', async () => {
    let fails = true
    const links: string[] = []
    const linkTo = async (addonId: string, stableId: string, deviceId: number): Promise<void> => {
      if (fails) throw new Error('store down')
      links.push(`${addonId}/${stableId}=${deviceId}`)
    }
    const offers = offersOf({ devices: async () => [], linkTo })
    await add(offers, CAST, 'host-1')
    fails = false
    const other = { ...find(HOUSE, 'other') }
    await offers.scanned(HOUSE, [other.candidate])
    await offers.scanned(HOUSE, [other.candidate])
    expect(links).toEqual([`${CAST}/host-1=${DEVICE}`])
  })
})
