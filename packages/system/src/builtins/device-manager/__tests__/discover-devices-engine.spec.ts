/**
 * `deviceManager.discoverDevices` on a provider whose discovery is engine-driven
 * (it declares only `getDiscoveryModes`, its own `discoverDevices` has nothing to
 * scan with) used to answer `[]` with no line: the branch accepted the request and
 * produced nothing (planning#1329). It runs the same orchestrator path
 * `discoverProvider` uses, and a failed scan reaches the caller instead of `[]`.
 *
 * Disarm: call `dp.discoverDevices({})` directly again and the engine row answers `[]`.
 */
import type { DiscoveryHit, DiscoveryMode, IScopedLogger, LogExtras } from '@dominevo/types'
import { DeviceType, normaliseIdentifiers } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DiscoveryOffers } from '../discovery-offers.js'
import type { DiscoveryOrchestratorDeps } from '../discovery-orchestrator.js'
import { type DiscoverDevicesContext, discoverDevices } from '../device-queries.js'

class QuietLogger implements IScopedLogger {
  readonly warn = vi.fn<(message: string, extras?: LogExtras) => void>()
  debug(): void {}
  info(): void {}
  error(): void {}
  child(): IScopedLogger {
    return this
  }
  withTags(): IScopedLogger {
    return this
  }
}

const probe: DiscoveryMode = { kind: 'http-probe', port: 80, path: '/', method: 'GET', tls: false }
const hit: DiscoveryHit = { modeIndex: 0, host: '10.0.0.7', port: 80 }

function candidate(stableId: string) {
  return { stableId, type: DeviceType.Container, suggestedName: stableId, prefilledConfig: {} }
}

/** A provider with engine discovery only: its own `discoverDevices` scans nothing. */
function engineProvider() {
  return {
    supportsDiscovery: async (_input: object) => true,
    getDiscoveryModes: async (_input: object): Promise<DiscoveryMode[]> => [probe],
    classifyDiscoveryHits: async (input: { hits: DiscoveryHit[] }) =>
      input.hits.map((h) => candidate(`found-${h.host}`)),
    discoverDevices: vi.fn(async (_input: object) => [candidate('never-the-engine')].slice(1)),
  }
}

function contextOf(
  provider: ReturnType<typeof engineProvider>,
  scan: DiscoveryOrchestratorDeps['scanNetwork'],
): DiscoverDevicesContext {
  const deps: DiscoveryOrchestratorDeps = {
    requireProvider: async () => provider,
    scanNetwork: scan,
    originStableIds: async () => new Set(),
    logger: new QuietLogger(),
  }
  const offers = new DiscoveryOffers({
    store: { listReadable: async () => [], linkTo: async () => {}, mark: () => 1 },
    owners: { preview: async () => ({ kind: 'none' }) },
    devices: async () => [],
    identities: () => [],
    integrations: async () => [],
    originStableIds: async () => new Set(),
    logger: new QuietLogger(),
  })
  return {
    host: { requireDeviceProvider: async () => provider, discoveryDeps: () => deps },
    offers,
  }
}

const emptyStats = { hostsProbed: 0, hits: 0, timeouts: 0, byMode: {} }

describe('discoverDevices on an engine-discovery provider', () => {
  it('returns what the engine found, classified by the provider', async () => {
    const provider = engineProvider()
    const pctx = contextOf(provider, async () => ({
      hits: [{ providerId: 'chromecast', hit }],
      subnetsScanned: ['10.0.0.0/24'],
      errors: [],
      stats: emptyStats,
    }))
    const found = await discoverDevices(pctx, { addonId: 'chromecast' })
    expect(found.map((c) => c.stableId)).toEqual(['found-10.0.0.7'])
  })

  it('hands on what the device says of itself', async () => {
    const said = {
      model: 'TV 1',
      playsVideo: false,
      identifiers: normaliseIdentifiers({ ip: '192.0.2.10' }).identifiers,
      integrationId: 'int_1',
    }
    const provider = {
      ...engineProvider(),
      classifyDiscoveryHits: async () => [{ ...candidate('tv'), ...said }],
    }
    const pctx = contextOf(provider, async () => ({
      hits: [{ providerId: 'x', hit }],
      subnetsScanned: [],
      errors: [],
      stats: emptyStats,
    }))
    expect(await discoverDevices(pctx, { addonId: 'x' })).toEqual([{ ...candidate('tv'), ...said }])
  })

  it('a scan that failed is an error the caller sees, never a silent []', async () => {
    const pctx = contextOf(engineProvider(), async () => {
      throw new Error('local-network is not available on this hub')
    })
    await expect(discoverDevices(pctx, { addonId: 'chromecast' })).rejects.toThrow(
      'local-network is not available',
    )
  })
})
