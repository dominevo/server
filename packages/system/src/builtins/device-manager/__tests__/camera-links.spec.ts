/**
 * Assistant camera-link tools (planning#1455): link devices to ONE camera by explicit id, previewed
 * by name; a container, the camera itself and an unknown id are refused, nothing else is linked.
 * Real addon over a real records world, like area-actions.spec.
 */
import type { IDeviceManagerProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { setup as harness } from './device-manager-harness.js'

async function setup() {
  const h = await harness()
  return { provider: h.provider, settings: h.settings }
}

async function registerDevice(
  provider: IDeviceManagerProvider,
  stableId: string,
  type: string,
  parentDeviceId: number | null = null,
): Promise<number> {
  const { id } = await provider.allocateDeviceId({ addonId: 'rtsp', stableId })
  await provider.registerDevice({
    addonId: 'rtsp',
    stableId,
    id,
    type,
    name: stableId,
    parentDeviceId,
    config: {},
  })
  return id
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  if (!(error instanceof Error)) throw new Error('expected a refusal')
  return error.message
}

async function world() {
  const { provider, settings } = await setup()
  const camera = await registerDevice(provider, 'cam-1', 'camera')
  const lamp = await registerDevice(provider, 'lamp', 'light')
  const siren = await registerDevice(provider, 'siren', 'switch')
  const box = await registerDevice(provider, 'box', 'container')
  const boxChild = await registerDevice(provider, 'box-child', 'sensor', box)
  return { provider, settings, camera, lamp, siren, box, boxChild }
}

async function linkedIds(provider: IDeviceManagerProvider, deviceId: number) {
  return (await provider.getLinkedDevices({ deviceId })).devices.map((d) => d.deviceId).sort()
}

describe('linkDevices', () => {
  it('previews by name, links only the named ids, and removes on request', async () => {
    const { provider, camera, lamp, siren } = await world()
    const preview = await provider.previewLinkDevices({ cameraId: camera, add: [lamp], remove: [] })
    expect(preview.cameraName).toBe('cam-1')
    expect(preview.adds).toEqual([{ deviceId: lamp, name: 'lamp' }])
    expect(preview.summary).toContain('lamp')
    const done = await provider.linkDevices({ cameraId: camera, add: [lamp, siren], remove: [] })
    expect(done.linkedDeviceIds.sort()).toEqual([lamp, siren].sort())
    expect(await linkedIds(provider, camera)).toEqual([lamp, siren].sort())
    await provider.linkDevices({ cameraId: camera, add: [], remove: [siren] })
    expect(await linkedIds(provider, camera)).toEqual([lamp])
  })

  it('refuses a container and lists its linkable children, linking nothing', async () => {
    const { provider, camera, lamp, box, boxChild } = await world()
    const input = { cameraId: camera, add: [lamp, box], remove: [] }
    const message = await refusal(provider.linkDevices(input))
    expect(message).toContain('container')
    expect(message).toContain('box-child')
    expect(await refusal(provider.previewLinkDevices(input))).toContain('box-child')
    expect(await linkedIds(provider, camera)).toEqual([])
    await provider.linkDevices({ cameraId: camera, add: [boxChild], remove: [] })
    expect(await linkedIds(provider, camera)).toContain(boxChild)
  })

  it('refuses the camera itself, an unknown id and a host that is not a camera', async () => {
    const { provider, camera, lamp } = await world()
    expect(
      await refusal(provider.linkDevices({ cameraId: camera, add: [camera], remove: [] })),
    ).toContain('itself')
    expect(
      await refusal(provider.linkDevices({ cameraId: camera, add: [999], remove: [] })),
    ).toContain('999')
    expect(
      await refusal(provider.linkDevices({ cameraId: lamp, add: [camera], remove: [] })),
    ).toContain('camera')
  })

  it('drops the unlinked device from the tracked events like the camera page, and says so in the preview', async () => {
    const { provider, settings, camera, lamp, siren } = await world()
    await provider.linkDevices({ cameraId: camera, add: [lamp, siren], remove: [] })
    const blob = await settings.readDeviceStore(camera)
    await settings.writeDeviceStore(camera, {
      ...blob,
      _linkedDeviceTrackedIds: [lamp, siren],
      _linkedDeviceNotificationShownIds: [lamp],
    })
    // The camera page reads its own stamp; the direct store write above does not change it.
    const input = { cameraId: camera, add: [], remove: [lamp] }
    const preview = await provider.previewLinkDevices(input)
    expect(preview.summary).toMatch(/tracked events/)
    expect(preview.summary).toMatch(/show\/hide-in-notification choice of "lamp" stays stored/)
    await provider.linkDevices(input)
    const after = await settings.readDeviceStore(camera)
    expect(after._linkedDeviceTrackedIds).toEqual([siren])
    expect(after._linkedDeviceNotificationShownIds).toEqual([lamp])
    expect(await linkedIds(provider, camera)).toEqual([siren])
  })

  it('re-plans on the stored list: an edit between preview and confirm leaves only the delta', async () => {
    const { provider, camera, lamp, siren } = await world()
    const input = { cameraId: camera, add: [lamp, siren], remove: [] }
    await provider.previewLinkDevices(input)
    await provider.linkDevices({ cameraId: camera, add: [lamp], remove: [] })
    const done = await provider.linkDevices(input)
    expect(done.linkedDeviceIds.sort()).toEqual([lamp, siren].sort())
    expect(await refusal(provider.linkDevices(input))).toMatch(/nothing to change/)
  })

  it('says in plain words that nothing was written when the list changes under the write', async () => {
    const { provider, settings, camera, lamp } = await world()
    const read = settings.readDeviceStore.getMockImplementation()
    if (read === undefined) throw new Error('the harness store has no implementation')
    let reads = 0
    // The plan reads the camera's store once, the write twice more (picks, then the stamp check):
    // the third read is where another editor lands.
    settings.readDeviceStore.mockImplementation(async (id: number) => {
      const blob = await read(id)
      if (id !== camera) return blob
      reads += 1
      if (reads !== 3) return blob
      const bumped = {
        ...blob,
        _linkedDevicesUpdatedAt: (Number(blob._linkedDevicesUpdatedAt) || 0) + 1,
      }
      await settings.writeDeviceStore(id, bumped)
      return bumped
    })
    const message = await refusal(
      provider.linkDevices({ cameraId: camera, add: [lamp], remove: [] }),
    )
    settings.readDeviceStore.mockImplementation(read)
    expect(message).toMatch(/changed by someone else/)
    expect(message).toMatch(/nothing was written/)
    expect(message).not.toMatch(/stale-stamp/)
    expect(await linkedIds(provider, camera)).toEqual([])
  })
})
