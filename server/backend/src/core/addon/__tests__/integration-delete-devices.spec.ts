/**
 * Deleting an integration over the REAL device manager, rows and registry (D1259): its devices go
 * with a tombstone, the ones that carried no integration included, and a device that stays keeps
 * its integration.
 */
import { type IScopedLogger, readErrorI18n } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  DIRECT,
  type HubHalf,
  makeOwnerWorld,
  type OwnerWorld,
} from '../../../../../../packages/system/src/builtins/device-manager/__tests__/device-owner-world.js'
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

async function castHub(): Promise<{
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
  w.addon(CAST, { ...DIRECT, instanceMode: 'single' })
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
