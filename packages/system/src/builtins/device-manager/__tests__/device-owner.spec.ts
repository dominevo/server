/**
 * The hub decides which integration owns a device BEFORE the device is created (D1256).
 * Every case goes through the cap methods a client calls, over real rows and a real registry.
 */
import { deviceAdoptionCapability, DeviceType, readErrorI18n } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DeviceRowStore } from '../device-row-store.js'
import { CONNECTION, DIRECT, makeOwnerWorld, SERVICES } from './device-owner-world.js'

const CAST = 'provider-cast'
const OTHER = 'provider-other'

/** The typed code of the refusal, or null when the call was not refused. */
async function refusalOf(run: Promise<unknown>): Promise<string | null> {
  try {
    await run
    return null
  } catch (err) {
    return readErrorI18n(err)?.code ?? `untyped: ${String(err)}`
  }
}

async function castWorld() {
  const w = await makeOwnerWorld({ [CAST]: 'Cast', [OTHER]: 'Other' })
  return { ...w, cast: w.addon(CAST, DIRECT) }
}

describe('adding a device without naming an integration', () => {
  it('creates the default integration when the addon has none, named after the addon', async () => {
    const w = await castWorld()
    const device = await w.adopt(CAST, 'tv-1')
    const rows = await w.integrations.listIntegrations()
    expect(rows.map((r) => [r.addonId, r.name])).toEqual([[CAST, 'Cast']])
    const id = rows[0]?.id
    expect(await w.ownerOf(device.id)).toBe(id)
    expect(device).toMatchObject({ integration: { id, name: 'Cast', created: true } })
    // The addon was handed the decision; it did not have to make one.
    expect(w.cast.handed).toEqual([id])
  })

  it('uses the one the addon has', async () => {
    const w = await castWorld()
    const row = await w.integrations.createIntegration({ addonId: CAST, name: 'Living room' })
    const device = await w.adopt(CAST, 'tv-1')
    expect(await w.ownerOf(device.id)).toBe(row.id)
    expect(device).toMatchObject({ integration: { id: row.id, created: false } })
    expect(await w.integrations.listIntegrations()).toHaveLength(1)
  })

  it('with several uses the lowest-numbered one that is on, and says so', async () => {
    const w = await castWorld()
    const first = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const second = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    await w.integrations.createIntegration({ addonId: CAST, name: 'Three' })
    await w.integrations.updateIntegration(first.id, { enabled: false })
    const device = await w.adopt(CAST, 'tv-1')
    expect(await w.ownerOf(device.id)).toBe(second.id)
    expect(w.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('several integrations'),
      expect.objectContaining({ tags: expect.objectContaining({ integrationId: second.id }) }),
    )
    expect(await w.integrations.listIntegrations()).toHaveLength(3)
  })

  it('prefers the default kind of the addon over a lower number', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cast' })
    w.addon(CAST, {
      ...DIRECT,
      canTest: true,
      kind: 'hub',
      kinds: [
        { id: 'hub', label: 'Hub', functionCap: 'device-provider' },
        {
          id: 'default',
          label: 'Cameras',
          functionCap: 'device-provider',
          canTest: false,
          creatable: false,
        },
      ],
    })
    await w.integrations.createIntegration({ addonId: CAST, name: 'NVR', info: { kind: 'hub' } })
    const own = await w.integrations.createIntegration({
      addonId: CAST,
      name: 'Cameras',
      info: { kind: 'default' },
    })
    const device = await w.adopt(CAST, 'cam-1')
    expect(await w.ownerOf(device.id)).toBe(own.id)
  })

  it('two adoptions at once make one integration', async () => {
    const w = await castWorld()
    const [a, b] = await Promise.all([w.adopt(CAST, 'tv-1'), w.adopt(CAST, 'tv-2')])
    const rows = await w.integrations.listIntegrations()
    expect(rows).toHaveLength(1)
    expect([await w.ownerOf(a.id), await w.ownerOf(b.id)]).toEqual([rows[0]?.id, rows[0]?.id])
  })

  it('manual creation follows the same rule', async () => {
    const w = await castWorld()
    const device = await w.h.provider.createDevice({
      addonId: CAST,
      type: DeviceType.Generic,
      config: { stableId: 'tv-1' },
    })
    expect(device.integration).toMatchObject({ name: 'Cast', created: true })
    expect(await w.ownerOf(device.id)).toBe(device.integration?.id)
  })

  it('an addon that drops the id it is handed still gets an owned device, children included', async () => {
    const w = await castWorld()
    w.cast.dropsIntegration = true
    w.cast.children = ['tv-1:volume', 'tv-1:input']
    const device = await w.adopt(CAST, 'tv-1')
    const owner = (await w.integrations.listIntegrations())[0]?.id
    const ids = await w.deviceIds()
    expect(ids).toHaveLength(3)
    expect(owner).toBeDefined()
    for (const id of ids) expect(await w.ownerOf(id)).toBe(owner)
    expect(device.integration?.id).toBe(owner)
  })

  it('keeps the integration of its own the addon chose', async () => {
    const w = await castWorld()
    await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const second = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    w.cast.stampsOwn = second.id
    const device = await w.adopt(CAST, 'tv-1')
    expect(await w.ownerOf(device.id)).toBe(second.id)
    expect(device.integration?.id).toBe(second.id)
  })
})

describe('refusals leave nothing behind', () => {
  it('an addon that needs a connection uses the one it has, the lowest-numbered of several', async () => {
    const w = await makeOwnerWorld({ [CAST]: 'Cam' })
    w.addon(CAST, CONNECTION)
    const first = await w.integrations.createIntegration({ addonId: CAST, name: 'First' })
    const only = await w.adopt(CAST, 'cam-1')
    expect(only.integration).toEqual({ id: first.id, name: 'First', created: false })
    const second = await w.integrations.createIntegration({ addonId: CAST, name: 'Second' })
    expect((await w.adopt(CAST, 'cam-2')).integration?.id).toBe(first.id)
    await w.integrations.updateIntegration(first.id, { enabled: false })
    expect((await w.adopt(CAST, 'cam-3')).integration?.id).toBe(second.id)
  })

  it('an addon that needs a connection says so', async () => {
    const w = await makeOwnerWorld()
    const fake = w.addon(CAST, CONNECTION)
    expect(await refusalOf(w.adopt(CAST, 'd-1'))).toBe('system.device-owner-required')
    expect(fake.handed).toEqual([])
    expect(await w.deviceIds()).toEqual([])
    expect(await w.integrations.listIntegrations()).toEqual([])
  })

  it('the only integration is off: refused, and no second one is made', async () => {
    const w = await castWorld()
    const row = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    await w.integrations.updateIntegration(row.id, { enabled: false })
    expect(await refusalOf(w.adopt(CAST, 'tv-1'))).toBe('system.device-owner-disabled')
    expect(w.cast.handed).toEqual([])
    expect(await w.integrations.listIntegrations()).toHaveLength(1)
  })

  it.each([
    false,
    true,
  ])('an integration the addon has not read yet is never guessed (older addon: %s)', async (silently) => {
    const w = await makeOwnerWorld({ [CAST]: 'Cam' })
    const cam = w.addon(CAST, {
      ...CONNECTION,
      discovery: { mode: 'lan', scopedToInstance: false },
      kind: 'recorder',
      kinds: [
        { id: 'single', label: 'Single', functionCap: 'device-provider', canTest: false },
        { id: 'recorder', label: 'Recorder', functionCap: 'device-provider' },
      ],
    })
    const recorder = await w.integrations.createIntegration({
      addonId: CAST,
      name: 'Recorder',
      info: { kind: 'recorder' },
    })
    cam.unread = { ids: [recorder.id], silently }
    expect(await refusalOf(w.adopt(CAST, 'cam-1'))).toBe('system.device-owner-unreadable')
    expect(cam.handed).toEqual([])
    expect(cam.records).toEqual([])
    // Once it is read, the recorder is not the default: the cameras get their own.
    cam.unread = { ids: [], silently }
    const added = (await w.adopt(CAST, 'cam-1')).integration
    expect(added).toMatchObject({ created: true })
    expect(added?.id).not.toBe(recorder.id)
  })

  it('an integration of another addon', async () => {
    const w = await castWorld()
    const foreign = await w.integrations.createIntegration({ addonId: OTHER, name: 'Theirs' })
    expect(await refusalOf(w.adopt(CAST, 'tv-1', foreign.id))).toBe('system.device-owner-foreign')
    expect(w.cast.handed).toEqual([])
    expect(await w.deviceIds()).toEqual([])
  })

  it('an integration that does not exist', async () => {
    const w = await castWorld()
    expect(await refusalOf(w.adopt(CAST, 'tv-1', 'int_9999'))).toBe('system.device-owner-unknown')
    expect(w.cast.handed).toEqual([])
  })

  it('a registry that cannot be read is not "the addon has none"', async () => {
    const w = await castWorld()
    w.unreadable.current = true
    expect(await refusalOf(w.adopt(CAST, 'tv-1'))).toBe('system.device-owner-unreadable')
    expect(w.cast.handed).toEqual([])
    expect(await w.integrations.listIntegrations()).toEqual([])
  })

  it('an owner that cannot be written: the device this call created is removed', async () => {
    const w = await castWorld()
    w.cast.dropsIntegration = true
    const write = vi
      .spyOn(DeviceRowStore.prototype, 'setIntegration')
      .mockRejectedValue(new Error('disk full'))
    try {
      await expect(w.adopt(CAST, 'tv-1')).rejects.toThrow('disk full')
    } finally {
      write.mockRestore()
    }
    expect(await w.deviceIds()).toEqual([])
    // Nothing is in the way of trying again.
    const device = await w.adopt(CAST, 'tv-1')
    expect(await w.ownerOf(device.id)).toBe(device.integration?.id)
  })
})

describe('an add that fails takes back only what it made', () => {
  it('two overlapping adds of one device under two integrations keep the device of the first', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    let calls = 0
    let open = (): void => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    w.cast.onCreate = async () => {
      calls += 1
      if (calls === 2) await gate
    }
    const first = w.adopt(CAST, 'tv-1', one.id)
    const second = refusalOf(w.adopt(CAST, 'tv-1', two.id))
    const device = await first
    open()
    expect(await second).toBe('system.device-already-owned')
    expect(await w.deviceIds()).toEqual([device.id])
    expect(await w.ownerOf(device.id)).toBe(one.id)
  })

  it('in doubt nothing is deleted: a device made while another add ran is kept and reported', async () => {
    const w = await castWorld()
    await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    w.cast.dropsIntegration = true
    const write = vi
      .spyOn(DeviceRowStore.prototype, 'setIntegration')
      .mockRejectedValue(new Error('disk full'))
    try {
      const runs = await Promise.allSettled([w.adopt(CAST, 'tv-1'), w.adopt(CAST, 'tv-2')])
      expect(runs.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    } finally {
      write.mockRestore()
    }
    const kept = await w.deviceIds()
    expect(kept).toHaveLength(2)
    for (const deviceId of kept) {
      expect(w.logger.error).toHaveBeenCalledWith(
        expect.stringContaining('not removed'),
        expect.objectContaining({ tags: { deviceId } }),
      )
    }
  })

  it('an integration deleted once the device was registered: refused, nothing left', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    w.cast.afterCreate = async () => {
      await w.integrations.deleteIntegration(one.id)
    }
    expect(await refusalOf(w.adopt(CAST, 'tv-1', one.id))).toBe('system.device-owner-unknown')
    expect(await w.deviceIds()).toEqual([])
  })

  it('an integration deleted before the device was registered: refused, nothing left', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    w.cast.onCreate = async () => {
      await w.integrations.deleteIntegration(one.id)
    }
    expect(await refusalOf(w.adopt(CAST, 'tv-1', one.id))).toBe('system.device-owner-unknown')
    expect(await w.deviceIds()).toEqual([])
  })

  it('a registry that stops answering after the integration was written keeps the device', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    w.cast.afterCreate = async () => {
      w.unreadable.current = true
    }
    const device = await w.adopt(CAST, 'tv-1', one.id)
    expect(await w.ownerOf(device.id)).toBe(one.id)
  })
})

describe('a provider that fails after it reserved the row', () => {
  it('manual creation: the empty row stays without an integration, and a retry uses it', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const create = () =>
      w.h.provider.createDevice({
        addonId: CAST,
        type: DeviceType.Generic,
        config: { stableId: 'tv-1' },
      })
    // The hub does not know the stable id of a manual add, so it cannot tell whose row this is.
    w.cast.onCreate = async () => {
      await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'tv-1' })
      throw new Error('login failed')
    }
    await expect(create()).rejects.toThrow('login failed')
    const [left, ...others] = await w.deviceIds()
    if (left === undefined) throw new Error('no row was left')
    expect(others).toEqual([])
    expect(await w.ownerOf(left)).toBeUndefined()

    w.cast.onCreate = async () => {}
    const device = await create()
    expect(device.id).toBe(left)
    expect(await w.ownerOf(left)).toBe(one.id)
    expect(await w.deviceIds()).toEqual([left])
  })

  it('adoption: the hub knows the device, and the empty row goes', async () => {
    const w = await castWorld()
    await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    w.cast.onCreate = async () => {
      await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'tv-1' })
      throw new Error('login failed')
    }
    await expect(w.adopt(CAST, 'tv-1')).rejects.toThrow('login failed')
    expect(await w.deviceIds()).toEqual([])
  })
})

describe('a device that already has an integration', () => {
  it('is not taken by adding it again under another one', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const device = await w.adopt(CAST, 'tv-1', one.id)
    expect(await refusalOf(w.adopt(CAST, 'tv-1', two.id))).toBe('system.device-already-owned')
    expect(await w.ownerOf(device.id)).toBe(one.id)
    expect(w.cast.handed).toEqual([one.id])
  })

  it('added again without a name keeps the one it has', async () => {
    const w = await castWorld()
    await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    await w.adopt(CAST, 'tv-1', two.id)
    const again = await w.adopt(CAST, 'tv-1')
    expect(again.integration?.id).toBe(two.id)
    expect(await w.ownerOf(again.id)).toBe(two.id)
  })

  it('one whose integration was deleted is free again', async () => {
    const w = await castWorld()
    const gone = await w.integrations.createIntegration({ addonId: CAST, name: 'Gone' })
    const device = await w.adopt(CAST, 'tv-1', gone.id)
    await w.integrations.deleteIntegration(gone.id)
    const next = await w.integrations.createIntegration({ addonId: CAST, name: 'Next' })
    await w.h.provider.setIntegrationId({ deviceId: device.id, integrationId: next.id })
    expect(await w.ownerOf(device.id)).toBe(next.id)
  })

  it('is moved only by an administrator, with its children', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const foreign = await w.integrations.createIntegration({ addonId: OTHER, name: 'Theirs' })
    w.cast.children = ['tv-1:volume']
    const device = await w.adopt(CAST, 'tv-1', one.id)
    const child = (await w.deviceIds()).find((id) => id !== device.id)
    if (child === undefined) throw new Error('no child')
    const move = (deviceId: number, integrationId: string) =>
      w.h.provider.moveToIntegration({ deviceId, integrationId })

    expect(await refusalOf(move(child, two.id))).toBe('system.device-owner-follows-parent')
    expect(await refusalOf(move(device.id, foreign.id))).toBe('system.device-owner-foreign')
    await move(device.id, two.id)
    expect([await w.ownerOf(device.id), await w.ownerOf(child)]).toEqual([two.id, two.id])
  })
})

describe('children', () => {
  it('a child pre-seeded before its parent is on its row follows the parent it names', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const device = await w.adopt(CAST, 'tv-1', one.id)
    const { id } = await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'tv-1:late' })
    await w.h.provider.applyInitialMeta({
      deviceId: id,
      integrationId: two.id,
      linkDeviceId: device.id,
    })
    expect(await w.ownerOf(id)).toBe(one.id)
  })

  it('a child pre-seeded with another integration follows its parent once registered', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const device = await w.adopt(CAST, 'tv-1', one.id)
    const register = (stableId: string, id: number, parentDeviceId: number) =>
      w.h.provider.registerDevice({
        addonId: CAST,
        stableId,
        id,
        type: 'generic',
        name: stableId,
        parentDeviceId,
        features: [],
        config: {},
      })
    // A runner that does not name the parent: the row carries the wrong one until it registers.
    const child = await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'child' })
    const grandchild = await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'grand' })
    await w.h.provider.setIntegrationId({ deviceId: child.id, integrationId: two.id })
    await register('grand', grandchild.id, child.id)
    await register('child', child.id, device.id)
    expect([await w.ownerOf(child.id), await w.ownerOf(grandchild.id)]).toEqual([one.id, one.id])
  })

  it('a child that names its parent never carries another integration, not even before', async () => {
    const w = await castWorld()
    const one = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const two = await w.integrations.createIntegration({ addonId: CAST, name: 'Two' })
    const device = await w.adopt(CAST, 'tv-1', one.id)
    const { id } = await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'child' })
    await w.h.provider.setIntegrationId({
      deviceId: id,
      integrationId: two.id,
      parentDeviceId: device.id,
    })
    expect(await w.ownerOf(id)).toBe(one.id)
  })

  it('a child registered with no integration takes the one of its parent', async () => {
    const w = await castWorld()
    const device = await w.adopt(CAST, 'tv-1')
    const { id } = await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'tv-1:late' })
    await w.h.provider.registerDevice({
      addonId: CAST,
      stableId: 'tv-1:late',
      id,
      type: 'generic',
      name: 'late',
      parentDeviceId: device.id,
      features: [],
      config: {},
    })
    expect(device.integration?.id).toBeDefined()
    expect(await w.ownerOf(id)).toBe(device.integration?.id)
  })
})

describe('devices that hang from an integration of another addon', () => {
  const RUNNER = 'core-block-3f0c9a52-6d1e-4c57-9b1a-1c2d3e4f5a6b'

  it.each(['composer', RUNNER])('%s goes under core-blocks', async (owner) => {
    const w = await castWorld()
    const blocks = await w.integrations.createIntegration({
      addonId: 'core-blocks',
      name: 'Blocks',
    })
    const { id } = await w.h.provider.allocateDeviceId({ addonId: owner, stableId: 'c-1' })
    await w.h.provider.setIntegrationId({ deviceId: id, integrationId: blocks.id })
    expect(await w.ownerOf(id)).toBe(blocks.id)
  })

  it('no other pair is allowed, in either direction', async () => {
    const w = await castWorld()
    const blocks = await w.integrations.createIntegration({
      addonId: 'core-blocks',
      name: 'Blocks',
    })
    const cast = await w.integrations.createIntegration({ addonId: CAST, name: 'Cast' })
    const mine = await w.h.provider.allocateDeviceId({ addonId: CAST, stableId: 'c-1' })
    const composed = await w.h.provider.allocateDeviceId({ addonId: 'composer', stableId: 'c-2' })
    const set = (deviceId: number, integrationId: string) =>
      refusalOf(w.h.provider.setIntegrationId({ deviceId, integrationId }))
    expect(await set(mine.id, blocks.id)).toBe('system.device-owner-foreign')
    expect(await set(composed.id, cast.id)).toBe('system.device-owner-foreign')
  })
})

describe('an addon with no device integrations', () => {
  it('adds its device with none, by declaration', async () => {
    const w = await makeOwnerWorld()
    const fake = w.addon(CAST, SERVICES)
    const device = await w.adopt(CAST, 'phone-1')
    expect(device).toMatchObject({ integration: null })
    expect(fake.handed).toEqual([undefined])
    expect(await w.integrations.listIntegrations()).toEqual([])
  })
})

describe('adopting through an account or a gateway', () => {
  /** An adoption provider that lands one device per id, as a published one does. */
  function adoption(w: Awaited<ReturnType<typeof makeOwnerWorld>>) {
    const calls: string[] = []
    w.registry.declareCapability(deviceAdoptionCapability)
    w.registry.registerProvider('device-adoption', CAST, {
      listCandidates: async () => ({ candidates: [], totalCount: 0, page: 1, pageSize: 1 }),
      adopt: async (input: { childNativeIds: readonly string[] }) => {
        const adopted = []
        for (const childNativeId of input.childNativeIds) {
          calls.push(childNativeId)
          const { id } = await w.h.provider.allocateDeviceId({
            addonId: CAST,
            stableId: childNativeId,
          })
          adopted.push({ childNativeId, parentDeviceId: id, accessoryDeviceIds: [] })
        }
        return { adopted }
      },
    })
    return calls
  }

  it('the adopted device is under the account, whether or not the addon wrote it', async () => {
    const w = await makeOwnerWorld()
    adoption(w)
    const row = await w.integrations.createIntegration({ addonId: CAST, name: 'Account' })
    const result = await w.h.provider.adoptionAdopt({
      addonId: CAST,
      integrationId: row.id,
      childNativeIds: ['a', 'b'],
    })
    for (const d of result.adopted) expect(await w.ownerOf(d.parentDeviceId)).toBe(row.id)
  })

  it('an account of another addon is refused before the addon is asked', async () => {
    const w = await makeOwnerWorld()
    const calls = adoption(w)
    const foreign = await w.integrations.createIntegration({ addonId: OTHER, name: 'Theirs' })
    const run = w.h.provider.adoptionAdopt({
      addonId: CAST,
      integrationId: foreign.id,
      childNativeIds: ['a'],
    })
    expect(await refusalOf(run)).toBe('system.device-owner-foreign')
    expect(calls).toEqual([])
  })

  it('a background job reports the refusal on the candidate', async () => {
    const w = await makeOwnerWorld()
    const calls = adoption(w)
    const { jobId } = await w.h.provider.adoptionStartJob({
      addonId: CAST,
      integrationId: 'int_9999',
      childNativeIds: ['a'],
      caller: { userId: 'admin', isAdmin: true },
    })
    const job = async () =>
      (await w.h.provider.adoptionListJobs({ addonId: CAST })).find((j) => j.jobId === jobId)
    await expect.poll(async () => (await job())?.state).toBe('done')
    expect((await job())?.results).toMatchObject([
      { outcome: 'failed', error: expect.stringContaining('does not exist') },
    ])
    expect(calls).toEqual([])
  })
})

describe('previewDeviceOwner', () => {
  it('answers what the add will do and creates nothing', async () => {
    const w = await castWorld()
    w.addon(OTHER, CONNECTION)
    const preview = (addonId: string, integrationId?: string) =>
      w.h.provider.previewDeviceOwner({
        addonId,
        ...(integrationId === undefined ? {} : { integrationId }),
      })
    expect(await preview(CAST)).toEqual({ kind: 'create', name: 'Cast' })
    expect(await w.integrations.listIntegrations()).toEqual([])
    const row = await w.integrations.createIntegration({ addonId: CAST, name: 'One' })
    const there = { kind: 'integration', integrationId: row.id, name: 'One' }
    expect(await preview(CAST)).toEqual(there)
    expect(await preview(CAST, row.id)).toEqual(there)
    expect(await refusalOf(preview(OTHER))).toBe('system.device-owner-required')
  })
})
