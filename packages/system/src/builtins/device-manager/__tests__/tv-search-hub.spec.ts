/** The search for TVs through the real device manager, its registries and its rows (planning#1541). */
import { DeviceFeature, DeviceType, type TvSearch } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DIRECT, makeOwnerWorld, type OwnerWorld } from './device-owner-world.js'

const CAST = 'provider-cast'
const tv = (stableId: string) => ({
  stableId,
  type: DeviceType.MediaPlayer,
  suggestedName: 'Living room',
  prefilledConfig: {},
  playsVideo: true,
})

async function world() {
  const w = await makeOwnerWorld({ [CAST]: 'Cast' })
  const cast = w.addon(CAST, DIRECT)
  cast.features = [DeviceFeature.MediaPlayerAcceptedFormats]
  return { ...w, cast }
}

async function search(w: OwnerWorld): Promise<TvSearch> {
  await w.h.provider.startTvSearch({})
  return vi.waitFor(async () => {
    const now = await w.h.provider.getTvSearch({})
    expect(now.state).not.toBe('searching')
    return now
  })
}

describe('TVs through the device manager', () => {
  it('finds one, adds it with an owner, and then no longer offers it', async () => {
    const w = await world()
    w.cast.tvs = [tv('tv-1')]
    const { found, providers } = await search(w)
    expect(providers).toBe('available')
    expect(found).toMatchObject([{ id: `${CAST}::tv-1`, name: 'Living room', addonName: 'Cast' }])
    const added = await w.h.provider.addFoundTv({ id: `${CAST}::tv-1` })
    if (!added.ok) throw new Error(added.reason)
    expect(await w.deviceIds()).toEqual([added.deviceId])
    expect(await w.ownerOf(added.deviceId)).toBeDefined()
    expect((await w.h.provider.getTvSearch({})).found).toEqual([])
    expect(await w.h.provider.addFoundTv({ id: `${CAST}::tv-1` })).toEqual({
      ok: true,
      deviceId: added.deviceId,
      alreadyAdded: true,
    })
  })

  it('looking for TVs makes no integration', async () => {
    const w = await world()
    w.cast.tvs = [tv('tv-1')]
    await search(w)
    expect(await w.integrations.listIntegrations()).toEqual([])
  })

  it('an integration switched off is off: not searched, and nothing of it is added', async () => {
    const w = await world()
    w.cast.tvs = [tv('tv-1')]
    await search(w)
    const row = await w.integrations.createIntegration({ addonId: CAST, name: 'Cast' })
    await w.integrations.updateIntegration(row.id, { enabled: false })
    expect(await search(w)).toMatchObject({ state: 'finished', providers: 'off', found: [] })
    expect(await w.h.provider.addFoundTv({ id: `${CAST}::tv-1` })).toEqual({
      ok: false,
      reason: 'integration-off',
    })
    expect(await w.deviceIds()).toEqual([])
  })

  it('no add-on that looks for TVs is none', async () => {
    const w = await world()
    expect(await search(w)).toMatchObject({ state: 'finished', providers: 'none', found: [] })
  })
})
