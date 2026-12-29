/**
 * A recipient that takes several pictures, but fewer than there are cameras, gets the mosaic
 * (D1321): no camera is left out by the room of its notifier. Judged per recipient and per member.
 */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { cappedAppEntries } from '../app-entry-cap.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import type {
  NcDispatcherDeps,
  NcNotificationAttachment,
  NcNotificationInput,
  NcTargetRef,
} from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'
import {
  MOSAIC,
  ONE_PICTURE,
  type PicturesHarness,
  SEVERAL,
  T0,
  groupOf,
  ownersOf,
  picturesHarness,
  rowOfCameras,
} from './support/camera-pictures-fixtures.js'

/** Three images and nothing else. */
const THREE: NcTargetRef = {
  ...SEVERAL,
  id: 'tgt-three',
  attachmentRoom: { max: 3, mediaTypes: ['image'] },
}
/** Four entries, footage included. */
const FOUR: NcTargetRef = {
  ...SEVERAL,
  id: 'tgt-four',
  attachmentRoom: { max: 4, mediaTypes: ['image', 'gif'] },
}
const APP: NcTargetRef = {
  ...SEVERAL,
  id: 'tgt-app',
  kind: 'dominevo-app',
  ownerUserId: 'u-one',
  liveGrant: true,
  controlsGrant: true,
  attachmentRoom: {
    max: 8,
    mediaTypes: ['image', 'gif', 'video', 'audio', 'live-grant', 'controls-grant'],
  },
}

const withGif: Partial<NcDispatcherDeps> = {
  renderEventMedia: async () => ({ gif: Uint8Array.from([7, 7]), mp4: null }),
}

async function send(
  row: NcOutboxEntry,
  targets: readonly NcTargetRef[],
  deps: Partial<NcDispatcherDeps> = {},
): Promise<{ readonly h: PicturesHarness; readonly sent: NcNotificationInput | undefined }> {
  const h = await picturesHarness({ targets, owners: [...ownersOf(9), MOSAIC], deps })
  await h.dispatcher.deliver(row)
  return { h, sent: h.sends[0]?.notification }
}

/** What an app delivery needs: an index, accounts, and a store that names each file by its owner. */
async function sendApp(
  row: NcOutboxEntry,
  targets: readonly NcTargetRef[],
): Promise<{ readonly h: PicturesHarness; readonly sent: NcNotificationInput | undefined }> {
  let next = 0
  return send(row, targets, {
    deliveryIndex: new NcDeliveryIndex(() => T0),
    usersWhoSeeDevice: async (_id, userIds) => userIds,
    deviceIdentity: (deviceId) => ({
      deviceId,
      type: DeviceType.Camera,
      name: `cam-${String(deviceId)}`,
      isCamera: true,
    }),
    indexArtifact: async () => {
      next += 1
      return { url: null, artifactId: `art-${String(next)}` }
    },
  })
}

function owners(
  h: PicturesHarness,
  list: readonly NcNotificationAttachment[] | undefined,
): readonly (string | undefined)[] {
  return (list ?? []).filter((a) => a.mediaType === 'image').map((a) => h.ownerOf(a.bytes))
}

const kinds = (list: readonly NcNotificationAttachment[] | undefined): readonly string[] =>
  (list ?? []).map((a) => a.mediaType)

const times = (count: number, kind: string): readonly string[] =>
  Array.from({ length: count }, () => kind)

describe('a notifier that takes three pictures', () => {
  it('gets one per camera of three cameras', async () => {
    const { h, sent } = await send(rowOfCameras(THREE, 3), [THREE])
    expect(owners(h, sent?.attachments)).toEqual(ownersOf(3))
  })

  it('gets the mosaic of four cameras, and the log says why', async () => {
    const { h, sent } = await send(rowOfCameras(THREE, 4), [THREE])
    expect(owners(h, sent?.attachments)).toEqual([MOSAIC])
    expect(h.lines).toContainEqual(
      expect.objectContaining({
        msg: 'the mosaic is sent: the notifier has no room for one picture per camera',
        deviceId: 101,
        meta: expect.objectContaining({ targetId: THREE.id, cameras: 4, others: 0, max: 3 }),
      }),
    )
  })

  it('is not charged for footage its kind does not take', async () => {
    const { h, sent } = await send(rowOfCameras(THREE, 3, { mediaGif: true }), [THREE], withGif)
    expect(owners(h, sent?.attachments)).toEqual(ownersOf(3))
  })
})

describe('the other entries of the notification', () => {
  it('count: four cameras and a gif do not fit in four', async () => {
    const fits = await send(rowOfCameras(FOUR, 4), [FOUR], withGif)
    expect(owners(fits.h, fits.sent?.attachments)).toEqual(ownersOf(4))
    const over = await send(rowOfCameras(FOUR, 4, { mediaGif: true }), [FOUR], withGif)
    expect(owners(over.h, over.sent?.attachments)).toEqual([MOSAIC])
    expect(kinds(over.sent?.attachments)).toEqual(['image', 'gif'])
  })

  it('do not count when the target setting takes them out', async () => {
    const { h, sent } = await send(
      rowOfCameras(FOUR, 4, { mediaGif: true, targetSettings: { attachment: 'image' } }),
      [FOUR],
      withGif,
    )
    expect(owners(h, sent?.attachments)).toEqual(ownersOf(4))
  })

  it('count the debug still sent beside the pictures', async () => {
    const { h, sent } = await send(
      rowOfCameras(THREE, 3, { targetSettings: { debugTools: true } }),
      [THREE],
    )
    // The mosaic alone: nothing can be drawn on a composed picture, so it has no still beside it.
    expect(owners(h, sent?.attachments)).toEqual([MOSAIC])
  })
})

describe('a group', () => {
  it('judges each member by its own room', async () => {
    const group = groupOf(SEVERAL, THREE, ONE_PICTURE)
    const { h, sent } = await send(rowOfCameras(group, 4), [group, SEVERAL, THREE, ONE_PICTURE])
    expect(owners(h, sent?.attachments)).toEqual(ownersOf(4))
    expect(Object.keys(sent?.memberAttachments ?? {}).toSorted()).toEqual(
      [ONE_PICTURE.id, THREE.id].toSorted(),
    )
    expect(owners(h, sent?.memberAttachments?.[THREE.id])).toEqual([MOSAIC])
  })

  it('puts the debug still of a member that gets the mosaic beside the mosaic', async () => {
    const group = groupOf(SEVERAL, THREE)
    const { h, sent } = await send(
      rowOfCameras(group, 4, { targetSettings: { debugTools: true } }),
      [group, SEVERAL, THREE],
    )
    const list = sent?.memberAttachments?.[THREE.id]
    expect(owners(h, list)[0]).toBe(MOSAIC)
    expect(list).toHaveLength(2)
  })

  it('hands an app member the mosaic once, with its own live views', async () => {
    const group = groupOf(SEVERAL, APP)
    const { sent } = await sendApp(rowOfCameras(group, 8, { mediaLive: true }), [
      group,
      SEVERAL,
      APP,
    ])
    expect(kinds(sent?.attachments)).toEqual(times(8, 'image'))
    expect(kinds(sent?.memberAttachments?.[APP.id])).toEqual([
      'image',
      'live-grant',
      'live-grant',
      'controls-grant',
    ])
  })
})

describe('the app', () => {
  it('gets eight pictures when nothing else is asked for', async () => {
    const { sent } = await sendApp(rowOfCameras(APP, 8, { mediaDevices: false }), [APP])
    expect(kinds(sent?.attachments)).toEqual(times(8, 'image'))
  })

  it('gives up its second live view before any picture', async () => {
    const { sent } = await sendApp(rowOfCameras(APP, 6, { mediaLive: true }), [APP])
    expect(kinds(sent?.attachments)).toEqual([...times(6, 'image'), 'live-grant', 'controls-grant'])
  })

  it('keeps room for the live view a notification opens on (planning#1715)', async () => {
    const row = rowOfCameras(APP, 7, { targetSettings: { opensOn: 'live' } })
    const { sent } = await sendApp(row, [APP])
    expect(kinds(sent?.attachments)).toEqual([
      'image',
      'live-grant',
      'live-grant',
      'controls-grant',
    ])
  })

  it('gets the mosaic when one live view and the controls leave no room', async () => {
    const { sent } = await sendApp(rowOfCameras(APP, 7, { mediaLive: true }), [APP])
    expect(kinds(sent?.attachments)).toEqual([
      'image',
      'live-grant',
      'live-grant',
      'controls-grant',
    ])
  })
})

describe('the bound of an app push', () => {
  it('gives up the second live view, then the last pictures', () => {
    const list: readonly NcNotificationAttachment[] = [
      ...Array.from({ length: 9 }, (_, i) => ({
        mediaType: 'image' as const,
        name: `camera-${String(i)}.jpg`,
      })),
      { mediaType: 'live-grant', url: 'live/d' },
      { mediaType: 'live-grant', url: 'live/d/2' },
    ]
    const capped = cappedAppEntries(list)
    expect(capped).toMatchObject({ liveDropped: 1, picturesDropped: 2 })
    expect(capped.entries.map((a) => a.name ?? a.url)).toEqual([
      ...Array.from({ length: 7 }, (_, i) => `camera-${String(i)}.jpg`),
      'live/d',
    ])
  })
})
