/**
 * The live views of a device linked to several cameras (D1321): the app gets one reference per
 * camera up to the cluster's bound, the first in today's form, each naming its camera, and only of
 * cameras its owner may see.
 */
import { describe, expect, it } from 'vitest'
import { APP_ENTRIES_MAX } from '../app-entry-cap.js'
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

describe('the room of the app', () => {
  it('gives up the second live view first, then the last pictures, and says so', async () => {
    const cameras = Array.from({ length: 9 }, (_, i) => ({
      ownerId: `nc-linked:x${String(i)}`,
      cameraId: 101 + i,
    }))
    const row = linkedRow(APP, undefined, LIVE)
    const many: NcOutboxEntry = {
      ...row,
      payload: {
        ...row.payload,
        subject: {
          ...row.payload.subject,
          linkedCameraIds: cameras.map((c) => c.cameraId),
          linkedMedia: { mosaicOwnerId: MOSAIC, cameras },
        },
      },
    }
    const index = new NcDeliveryIndex(() => T0)
    let next = 0
    const h = await picturesHarness({
      targets: [APP],
      owners: cameras.map((c) => c.ownerId),
      deps: {
        deliveryIndex: index,
        usersWhoSeeDevice: async (_id, userIds) => userIds,
        indexArtifact: async () => {
          next += 1
          return { url: null, artifactId: `art-${String(next)}` }
        },
      },
    })
    await h.dispatcher.deliver(many)
    const sent = h.sends[0]?.notification.attachments ?? []
    expect(sent).toHaveLength(APP_ENTRIES_MAX)
    expect(sent.filter((a) => a.mediaType === 'live-grant')).toHaveLength(1)
    expect(h.lines).toContainEqual(
      expect.objectContaining({
        msg: 'app notification cut to the entries a push may carry',
        deviceId: 101,
        meta: expect.objectContaining({ liveDropped: 1, picturesDropped: 2 }),
      }),
    )
  })
})
