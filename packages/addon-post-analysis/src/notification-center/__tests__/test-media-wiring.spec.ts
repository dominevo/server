/**
 * `notification-rules.produceTestMedia` through a REAL centre: every dep the producer reads
 * is the one the centre was given. A dep dropped from the wiring turns one answer here.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeviceType, type NcTestMediaKind } from '@dominevo/types'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { NcDeviceAccess } from '../device-access.js'
import type { NcDeviceIdentity } from '../device-directory.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const CAMERA = 615
const OWNED_CAMERA = 616
const PLUG = 7
const JPEG = Buffer.from('jpeg-bytes').toString('base64')

const DEVICES: readonly NcDeviceIdentity[] = [
  { deviceId: CAMERA, type: DeviceType.Camera, name: 'Gate', isCamera: true },
  { deviceId: OWNED_CAMERA, type: DeviceType.Camera, name: 'Study', isCamera: true },
  { deviceId: PLUG, type: DeviceType.Switch, name: 'Plug', isCamera: false },
]

const centers: NotificationCenter[] = []

afterEach(async () => {
  for (const center of centers.splice(0)) await center.stop()
})

async function makeHarness() {
  const getSnapshot = vi.fn(async () => ({ base64: JPEG, contentType: 'image/jpeg' }))
  const publishArtifact = vi.fn(async () => 'https://hub.example.com/a/1')
  const renderEventMedia = vi.fn(async () => ({
    mp4: new Uint8Array([1, 2, 3]),
    gif: new Uint8Array([4, 5]),
  }))
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => [],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
      publicUrlBase: async () => 'https://hub.example.com',
      renderEventMedia,
      publishArtifact,
      deliveryIndex: new NcDeliveryIndex(() => 1_800_000_000_000),
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => DEVICES,
    readNodeDirectory: async () => ({
      nodes: [{ id: 'hub', name: 'hub', isHub: true, isOnline: true }],
      complete: true,
    }),
    readRunnerStates: { coreBlocks: async () => [], nodeAddons: async () => [] },
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    alertReconcileIntervalMs: 3_600_000,
    getSnapshot,
    getDeviceAccess: async (deviceId): Promise<NcDeviceAccess | null> =>
      deviceId === OWNED_CAMERA
        ? { ownedDeviceId: OWNED_CAMERA, ownerUserId: 'alice', grantees: [] }
        : null,
    usersWhoSeeDevice: async (_deviceId, users) => users.filter((id) => id === 'bob'),
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  const ask = async (cameraDeviceId: number, kinds: NcTestMediaKind[], audienceUserId?: string) => {
    const out = await center
      .buildProvider()
      .produceTestMedia({
        cameraDeviceId,
        kinds,
        liveUserId: audienceUserId ?? 'admin1',
        ...(audienceUserId !== undefined ? { audienceUserId } : {}),
      })
    return out.media
  }
  return { ask, getSnapshot, publishArtifact, renderEventMedia }
}

describe('produceTestMedia, wired by the centre', () => {
  it('reads the snapshot and the artifact plane it was given', async () => {
    const h = await makeHarness()
    expect(await h.ask(CAMERA, ['image'])).toEqual([
      { kind: 'image', status: 'produced', url: expect.stringMatching(/^media\/test-\d+\/still$/) },
    ])
    expect(h.getSnapshot).toHaveBeenCalledWith(CAMERA, { force: true })
    expect(h.publishArtifact).toHaveBeenCalledTimes(1)
  })

  it('checks the camera against the device directory', async () => {
    const h = await makeHarness()
    expect(await h.ask(PLUG, ['image'])).toEqual([
      { kind: 'image', status: 'refused', reason: 'not-a-camera' },
    ])
    expect(await h.ask(999, ['image'])).toEqual([
      { kind: 'image', status: 'refused', reason: 'camera-not-found' },
    ])
    expect(h.getSnapshot).not.toHaveBeenCalled()
  })

  it('asks the hub access model and the ownership for a named audience', async () => {
    const h = await makeHarness()
    expect((await h.ask(CAMERA, ['image'], 'bob'))[0]?.status).toBe('produced')
    expect(await h.ask(CAMERA, ['image'], 'mallory')).toEqual([
      { kind: 'image', status: 'refused', reason: 'no-access' },
    ])
    // bob passes the access model; the ownership of this camera does not include him.
    expect(await h.ask(OWNED_CAMERA, ['image'], 'bob')).toEqual([
      { kind: 'image', status: 'refused', reason: 'no-access' },
    ])
    expect((await h.ask(OWNED_CAMERA, ['image'], 'alice'))[0]?.status).toBe('produced')
  })

  it('reads the ring retention from the rules: no rule asks for footage, so no cut', async () => {
    const h = await makeHarness()
    expect(await h.ask(CAMERA, ['gif'])).toEqual([
      { kind: 'gif', status: 'refused', reason: 'no-clip-ring' },
    ])
    expect(h.renderEventMedia).not.toHaveBeenCalled()
  })

  it('holds one ask at a time across provider calls', async () => {
    const h = await makeHarness()
    let release: () => void = () => {}
    h.getSnapshot.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return { base64: JPEG, contentType: 'image/jpeg' }
    })
    const first = h.ask(CAMERA, ['image'])
    await vi.waitFor(() => expect(h.getSnapshot).toHaveBeenCalledTimes(1))
    expect(await h.ask(CAMERA, ['image'])).toEqual([
      { kind: 'image', status: 'refused', reason: 'busy' },
    ])
    release()
    expect((await first)[0]?.status).toBe('produced')
  })
})
