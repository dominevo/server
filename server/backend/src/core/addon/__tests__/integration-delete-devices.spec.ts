/**
 * Deleting an integration over the REAL device manager, rows and registry (D1259): its devices go
 * with a tombstone, the ones that carried no integration included, and a device that stays keeps
 * its integration.
 */
import {
  type IntegrationInstanceDescription,
  type IScopedLogger,
  readErrorI18n,
  SERVICE_INSTANCE_INFO_KEY,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  CONNECTION,
  DIRECT,
  type HubHalf,
  makeOwnerWorld,
  type OwnerWorld,
} from '../../../../../../packages/system/src/builtins/device-manager/__tests__/device-owner-world.js'
import { buildIntegrationsProvider } from '../../../api/core/cap-providers.js'
import { withInstanceLifecycle } from '../instance-lifecycle.js'

const CAST = 'provider-cast'

function logger(): IScopedLogger {
  const log: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log
}

async function castHub(
  description: IntegrationInstanceDescription = { ...DIRECT, instanceMode: 'single' },
): Promise<{
  readonly w: OwnerWorld
  readonly remove: (id: string) => Promise<unknown>
}> {
  let world: OwnerWorld | null = null
  let remove: ((id: string) => Promise<unknown>) | null = null
  const hubHalf: HubHalf = (addonId, provider, { integrations }) => {
    const wrapped = withInstanceLifecycle(addonId, provider, {
      logger: logger(),
      integrations: () => integrations,
      deviceManager: () => world?.h.provider ?? null,
      eventBus: { emit: vi.fn() },
      providerFor: () => provider,
      holders: () => [],
      manifestRole: () => undefined,
    })
    remove = (id) => wrapped.deleteInstance({ id })
    return wrapped
  }
  const w = await makeOwnerWorld({ [CAST]: 'Cast' }, hubHalf)
  world = w
  w.addon(CAST, description)
  if (remove === null) throw new Error('the addon was not registered')
  return { w, remove }
}

describe('deleting an integration', () => {
  it('removes its devices with a tombstone, and the ones of its addon that carried none', async () => {
    const { w, remove } = await castHub()
    const tv = await w.adopt(CAST, 'tv-1')
    const older = await w.register(CAST, 'tv-older')
    const [row] = await w.integrations.listIntegrations()
    if (row === undefined) throw new Error('no integration')
    await remove(row.id)
    expect(await w.deviceIds()).toEqual([])
    expect(await w.integrations.listIntegrations()).toEqual([])
    const gone = await w.h.provider.listDeletedSince({ sinceMs: 0 })
    expect(gone.map((t) => t.deviceId).toSorted((a, b) => a - b)).toEqual([tv.id, older])
  })

  it('of the last account: a device left over from an account deleted before is not deleted with it', async () => {
    const { w, remove } = await castHub(CONNECTION)
    const a = await w.integrations.createIntegration({ addonId: CAST, name: 'A' })
    const b = await w.integrations.createIntegration({ addonId: CAST, name: 'B' })
    await w.adopt(CAST, 'lamp-a', a.id)
    const left = await w.adopt(CAST, 'lamp-b', b.id)
    await w.integrations.deleteIntegration(b.id)
    await remove(a.id)
    expect(await w.deviceIds()).toEqual([left.id])
    expect(await w.ownerOf(left.id)).toBe(b.id)
  })

  it('the same for devices reached one by one, which a repair would give to the one left', async () => {
    const { w, remove } = await castHub()
    const a = await w.integrations.createIntegration({ addonId: CAST, name: 'A' })
    const b = await w.integrations.createIntegration({ addonId: CAST, name: 'B' })
    const left = await w.adopt(CAST, 'tv-b', b.id)
    await w.integrations.deleteIntegration(b.id)
    await remove(a.id)
    expect(await w.deviceIds()).toEqual([left.id])
  })

  it('one of two: only its devices go, and the ones that name none stay', async () => {
    const { w, remove } = await castHub(CONNECTION)
    const a = await w.integrations.createIntegration({ addonId: CAST, name: 'A' })
    const b = await w.integrations.createIntegration({ addonId: CAST, name: 'B' })
    await w.adopt(CAST, 'lamp-a', a.id)
    const kept = await w.adopt(CAST, 'lamp-b', b.id)
    const unowned = await w.register(CAST, 'lamp-x')
    await remove(a.id)
    expect(await w.deviceIds()).toEqual([kept.id, unowned])
    expect(await w.ownerOf(kept.id)).toBe(b.id)
    expect(await w.ownerOf(unowned)).toBeUndefined()
  })

  it('a device under one of another addon goes too: the report counts it as its own top', async () => {
    const { w, remove } = await castHub()
    const box = await w.register('provider-box', 'box-1')
    const tv = await w.register(CAST, 'tv-1', box)
    const only = await w.integrations.createIntegration({ addonId: CAST, name: 'Cast' })
    await w.h.provider.repairOwnership({ addonId: CAST })
    expect(await w.ownerOf(tv)).toBe(only.id)
    await remove(only.id)
    expect(await w.deviceIds()).toEqual([box])
  })

  it('one device that cannot be removed: the others go, the integration stays and names it', async () => {
    const { w, remove } = await castHub()
    const stuck = await w.adopt(CAST, 'tv-stuck')
    const other = await w.adopt(CAST, 'tv-other')
    const live = w.h.registry.getById(stuck.id)
    if (live === null) throw new Error('not live')
    vi.spyOn(live, 'removeDevice').mockRejectedValueOnce(new Error('busy'))
    const [row] = await w.integrations.listIntegrations()
    if (row === undefined) throw new Error('no integration')

    const refusal: unknown = await remove(row.id).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(Error)
    expect(readErrorI18n(refusal instanceof Error ? refusal.cause : null)).toMatchObject({
      code: 'system.integration-devices-remain',
      params: { devices: 'tv-stuck' },
    })
    expect(await w.integrations.listIntegrations()).toHaveLength(1)
    expect(await w.deviceIds()).toEqual([stuck.id])
    expect(await w.ownerOf(stuck.id)).toBe(row.id)
    expect(await w.deviceIds()).not.toContain(other.id)

    await remove(row.id)
    expect(await w.deviceIds()).toEqual([])
    expect(await w.integrations.listIntegrations()).toEqual([])
  })
})

describe('the ownership report over the list the hub really answers', () => {
  it('an integration the Integrations page hides still exists', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' }, undefined, {
      listed: (integrations) => {
        const hub = {
          getIntegrationRegistry: () => integrations,
          // The manifest says services: `integrations.list` hides every row of the addon.
          listAddons: () => [
            { manifest: { id: CAST, name: 'Cast', integrationRole: 'services', capabilities: [] } },
          ],
          getCapabilityRegistry: () => null,
        }
        return buildIntegrationsProvider(hub as never, { createLogger: logger } as never)
      },
    })
    w.addon(CAST, DIRECT)
    const hidden = await w.integrations.createIntegration({ addonId: CAST, name: 'Hidden' })
    const tv = await w.register(CAST, 'tv-1')
    await w.h.settingsStore.backend.updateWhere({
      collection: 'device-manager:devices',
      filter: { where: { deviceId: tv } },
      data: { integrationId: hidden.id },
    })
    // The row was written behind the device manager: let its copy of the rows expire.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60 * 60_000 })
    try {
      expect(await w.h.provider.ownershipReport()).toMatchObject({
        checked: 1,
        owned: 1,
        issues: [],
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a services instance is not an integration a device can go to', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' })
    w.addon(CAST, DIRECT)
    await w.integrations.createIntegration({
      addonId: CAST,
      name: 'Relay',
      info: { [SERVICE_INSTANCE_INFO_KEY]: true },
    })
    await w.register(CAST, 'tv-1')
    expect(await w.h.provider.ownershipReport()).toMatchObject({
      issues: [{ repair: { kind: 'create' } }],
    })
  })
})
