/**
 * The live views of a device linked to several cameras (D1321): the app gets one reference per
 * camera up to the cluster's bound, the first in today's form, each naming its camera, and only of
 * cameras its owner may see.
 */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { NcDispatcherDeps, NcNotificationAttachment, NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import {
  MOSAIC,
  OWNERS,
  type PicturesHarness,
  SEVERAL,
  T0,
  groupOf,
  linkedRow,
  picturesHarness,
} from './support/camera-pictures-fixtures.js'

const APP: NcTargetRef = {
  ...SEVERAL,
  id: 'tgt-app',
  kind: 'dominevo-app',
  ownerUserId: 'u-one',
  liveGrant: true,
}
const APP_TWO: NcTargetRef = { ...APP, id: 'tgt-app-two', ownerUserId: 'u-two' }
const ALL_OWNERS = [OWNERS[101], OWNERS[102], OWNERS[103], MOSAIC]

interface Sent {
  readonly h: PicturesHarness
  readonly index: NcDeliveryIndex
  readonly live: readonly NcNotificationAttachment[]
}

async function send(
  row: NcOutboxEntry,
  targets: readonly NcTargetRef[] = [APP],
  deps: Partial<NcDispatcherDeps> = {},
): Promise<Sent> {
  const index = new NcDeliveryIndex(() => T0)
  let next = 0
  const h = await picturesHarness({
    targets,
    owners: ALL_OWNERS,
    deps: {
      deliveryIndex: index,
      usersWhoSeeDevice: async (_deviceId, userIds) => userIds,
      indexArtifact: async () => {
        next += 1
        return { url: null, artifactId: `art-${String(next)}` }
      },
      ...deps,
    },
  })
  await h.dispatcher.deliver(row)
  const live = (h.sends[0]?.notification.attachments ?? []).filter(
    (a) => a.mediaType === 'live-grant',
  )
  return { h, index, live }
}

const LIVE: Partial<NcOutboxPayload> = { mediaLive: true, mediaDevices: false }

describe('live views of a device linked to several cameras', () => {
  it('are two, the first camera first, each naming its camera', async () => {
    const { index, live, h } = await send(linkedRow(APP, undefined, LIVE))
    const ref = index.refOf(h.sends[0] === undefined ? '' : `rule-1:sev-1:${APP.id}`)
    expect(live).toEqual([
      { mediaType: 'live-grant', url: `live/${String(ref)}`, name: 'Camera 101' },
      { mediaType: 'live-grant', url: `live/${String(ref)}/2`, name: 'Camera 102' },
    ])
    const found = index.lookup(String(ref), 'u-one')
    expect(found.ok && found.record.liveCameras).toEqual({ 'u-one': [101, 102] })
    expect(found.ok && found.record.cameraDeviceId).toBe(101)
  })

  it('are one when the cluster says one', async () => {
    const { live } = await send(linkedRow(APP, undefined, LIVE), [APP], {
      cameraPictures: () => ({ linkedCamerasDefault: 'each', liveCamerasMax: 1 }),
    })
    expect(live.map((a) => a.name)).toEqual(['Camera 101'])
  })

  it('leave out a camera the owner may not see, and say so on that camera', async () => {
    const { h, live } = await send(linkedRow(APP, undefined, LIVE), [APP], {
      usersWhoSeeDevice: async (deviceId, userIds) => (deviceId === 101 ? [] : userIds),
    })
    expect(live.map((a) => a.name)).toEqual(['Camera 102', 'Camera 103'])
    expect(live[0]?.url).not.toMatch(/\/2$/)
    expect(h.lines).toContainEqual(
      expect.objectContaining({
        msg: 'live view left out: its recipient may not see the camera',
        deviceId: 101,
      }),
    )
  })

  it('are none, with the reason on the row, when the owner may see no camera', async () => {
    const index = new NcDeliveryIndex(() => T0)
    const h = await picturesHarness({
      targets: [APP],
      owners: ALL_OWNERS,
      deps: { deliveryIndex: index, usersWhoSeeDevice: async () => [] },
    })
    const result = await h.dispatcher.deliver(linkedRow(APP, undefined, LIVE))
    expect(result).toMatchObject({ ok: true, liveOmitted: 'no-camera-access' })
  })

  it('are the first one alone, unnamed, when who may see the cameras cannot be read', async () => {
    const { h, live, index } = await send(linkedRow(APP, undefined, LIVE), [APP], {
      usersWhoSeeDevice: async () => {
        throw new Error('auth unavailable')
      },
    })
    const ref = String(index.refOf(`rule-1:sev-1:${APP.id}`))
    expect(live).toEqual([{ mediaType: 'live-grant', url: `live/${ref}` }])
    expect(h.lines.some((l) => l.level === 'warn' && l.deviceId === 101)).toBe(true)
    const found = index.lookup(ref, 'u-one')
    expect(found.ok).toBe(true)
    expect(found.ok && found.record.liveCameras).toBeUndefined()
  })

  it('are each member’s own in a group', async () => {
    const group = groupOf(APP, APP_TWO)
    const { h, index } = await send(linkedRow(group, undefined, LIVE), [group, APP, APP_TWO], {
      usersWhoSeeDevice: async (deviceId, userIds) =>
        userIds.filter((id) => id === 'u-one' || deviceId !== 101),
    })
    const names = (id: string): readonly (string | undefined)[] =>
      (h.sends[0]?.notification.memberAttachments?.[id] ?? [])
        .filter((a) => a.mediaType === 'live-grant')
        .map((a) => a.name)
    expect(names(APP.id)).toEqual(['Camera 101', 'Camera 102'])
    expect(names(APP_TWO.id)).toEqual(['Camera 102', 'Camera 103'])
    const found = index.lookup(String(index.refOf(`rule-1:sev-1:${group.id}`)), 'u-two')
    expect(found.ok && found.record.liveCameras).toEqual({
      'u-one': [101, 102],
      'u-two': [102, 103],
    })
  })

  it('keep the list one phone was offered when the read for another phone of its owner fails', async () => {
    const second: NcTargetRef = { ...APP, id: 'tgt-app-second' }
    const group = groupOf(APP, second)
    let reads = 0
    const { h, index } = await send(linkedRow(group, undefined, LIVE), [group, APP, second], {
      usersWhoSeeDevice: async (_deviceId, userIds) => {
        reads += 1
        // The first phone reads two cameras; the second phone's read fails.
        if (reads > 2) throw new Error('auth unavailable')
        return userIds
      },
    })
    const ref = String(index.refOf(`rule-1:sev-1:${group.id}`))
    const urls = (id: string): readonly (string | undefined)[] =>
      (h.sends[0]?.notification.memberAttachments?.[id] ?? [])
        .filter((a) => a.mediaType === 'live-grant')
        .map((a) => a.url)
    expect(urls(APP.id)).toEqual([`live/${ref}`, `live/${ref}/2`])
    expect(urls(second.id)).toEqual([`live/${ref}`])
    const found = index.lookup(ref, 'u-one')
    expect(found.ok && found.record.liveCameras).toEqual({ 'u-one': [101, 102] })
  })

  it('of a device with ONE camera are as they were: one reference, no name, no access read', async () => {
    const reads: number[] = []
    const row = linkedRow(APP, undefined, LIVE)
    const { linkedCameraIds: _ids, linkedMedia: _media, ...subject } = row.payload.subject
    const { live, index } = await send({ ...row, payload: { ...row.payload, subject } }, [APP], {
      usersWhoSeeDevice: async (deviceId, userIds) => {
        reads.push(deviceId)
        return userIds
      },
    })
    const ref = String(index.refOf(`rule-1:sev-1:${APP.id}`))
    expect(live).toEqual([{ mediaType: 'live-grant', url: `live/${ref}` }])
    expect(reads).toEqual([])
  })
})

describe('the live view of a device that is no camera', () => {
  const LOCK = 7001
  const identities: NonNullable<NcDispatcherDeps['deviceIdentity']> = (deviceId) => ({
    deviceId,
    type: deviceId === LOCK ? DeviceType.Lock : DeviceType.Camera,
    name: `Device ${String(deviceId)}`,
    isCamera: deviceId !== LOCK,
  })

  /** A row whose subject is one device, linked to no camera the row names. */
  function rowOf(deviceId: number, target: NcTargetRef = APP): NcOutboxEntry {
    const row = linkedRow(target, undefined, LIVE)
    const { linkedCameraIds: _ids, linkedMedia: _media, ...subject } = row.payload.subject
    return {
      ...row,
      deviceId,
      payload: { ...row.payload, subject: { ...subject, deviceId } },
    }
  }

  it('is not offered: the row says why, on a line tagged with the device', async () => {
    const { h, live, index } = await send(rowOf(LOCK), [APP], { deviceIdentity: identities })
    expect(live).toEqual([])
    // The delivery is indexed for its pictures; no camera is registered to be viewed live.
    const found = index.lookup(String(index.refOf(`rule-1:sev-1:${APP.id}`)), 'u-one')
    expect(found.ok && found.record.liveCameras).toBeUndefined()
    expect(h.lines).toContainEqual(
      expect.objectContaining({
        msg: 'notification goes without its live view',
        deviceId: LOCK,
      }),
    )
  })

  it('names the reason on the delivery, to a group too', async () => {
    const group = groupOf(APP, APP_TWO)
    const h = await picturesHarness({
      targets: [group, APP, APP_TWO],
      owners: ALL_OWNERS,
      deps: { deliveryIndex: new NcDeliveryIndex(() => T0), deviceIdentity: identities },
    })
    const result = await h.dispatcher.deliver(rowOf(LOCK, group))
    expect(result).toMatchObject({ ok: true, liveOmitted: 'no-camera' })
  })

  it('stays as it was for a camera, and for a device the directory does not know', async () => {
    const camera = await send(rowOf(101), [APP], { deviceIdentity: identities })
    expect(camera.live).toHaveLength(1)
    const unknown = await send(rowOf(LOCK), [APP], { deviceIdentity: () => undefined })
    expect(unknown.live).toHaveLength(1)
  })
})
