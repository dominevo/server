/**
 * What each recipient is shown of a device linked to several cameras (D1321): one picture per
 * camera where the notifier takes several, the composed one where it takes one, per member of a
 * group too, and nothing composed that nobody needs.
 */
import { describe, expect, it } from 'vitest'
import type { NcTargetRef } from '../dispatcher.js'
import {
  MOSAIC,
  ONE_PICTURE,
  OWNERS,
  SEVERAL,
  groupOf,
  linkedRow,
  picturesHarness,
  shippedOwners,
} from './support/camera-pictures-fixtures.js'

const EACH = [OWNERS[101], OWNERS[102], OWNERS[103]]
const ALL = [...EACH, MOSAIC]

const mosaicByDefault = {
  cameraPictures: () => ({ linkedCamerasDefault: 'mosaic' as const, liveCamerasMax: 2 as const }),
}

describe('a rule that stored no choice', () => {
  it('sends one picture per camera to a notifier that takes several, and composes nothing', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: ALL })
    await h.dispatcher.deliver(linkedRow(SEVERAL))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual(EACH)
    expect(h.reads).not.toContain(MOSAIC)
  })

  it('sends the composed picture to a notifier that takes one, never the first camera alone', async () => {
    const h = await picturesHarness({ targets: [ONE_PICTURE], owners: ALL })
    await h.dispatcher.deliver(linkedRow(ONE_PICTURE))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([MOSAIC])
  })

  it('follows the cluster setting when it says mosaic', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: ALL, deps: mosaicByDefault })
    await h.dispatcher.deliver(linkedRow(SEVERAL))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([MOSAIC])
  })
})

describe('a rule that stored its choice', () => {
  it('mosaic wins over the cluster default', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: ALL })
    await h.dispatcher.deliver(linkedRow(SEVERAL, 'mosaic'))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([MOSAIC])
  })

  it('each wins over a mosaic default', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: ALL, deps: mosaicByDefault })
    await h.dispatcher.deliver(linkedRow(SEVERAL, 'each'))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual(EACH)
  })

  it('each still gives a notifier that takes one the composed picture', async () => {
    const h = await picturesHarness({ targets: [ONE_PICTURE], owners: ALL })
    await h.dispatcher.deliver(linkedRow(ONE_PICTURE, 'each'))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([MOSAIC])
  })
})

describe('a group', () => {
  it('gives each member what its own notifier takes, in one delivery', async () => {
    const group = groupOf(SEVERAL, ONE_PICTURE)
    const h = await picturesHarness({ targets: [group, SEVERAL, ONE_PICTURE], owners: ALL })
    await h.dispatcher.deliver(linkedRow(group))
    const sent = h.sends[0]?.notification
    expect(shippedOwners(h, sent?.attachments)).toEqual(EACH)
    expect(Object.keys(sent?.memberAttachments ?? {})).toEqual([ONE_PICTURE.id])
    expect(shippedOwners(h, sent?.memberAttachments?.[ONE_PICTURE.id])).toEqual([MOSAIC])
  })

  it('composes nothing when every member takes several', async () => {
    const group = groupOf(SEVERAL)
    const h = await picturesHarness({ targets: [group, SEVERAL], owners: ALL })
    await h.dispatcher.deliver(linkedRow(group))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual(EACH)
    expect(h.reads).not.toContain(MOSAIC)
  })

  it('carries the composed picture alone when every member takes one', async () => {
    const group = groupOf(ONE_PICTURE)
    const h = await picturesHarness({ targets: [group, ONE_PICTURE], owners: ALL })
    await h.dispatcher.deliver(linkedRow(group))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([MOSAIC])
    expect(h.sends[0]?.notification.memberAttachments).toBeUndefined()
  })

  it("a target setting that wants no picture narrows the members' own lists too", async () => {
    const group = groupOf(SEVERAL, ONE_PICTURE)
    const h = await picturesHarness({ targets: [group, SEVERAL, ONE_PICTURE], owners: ALL })
    await h.dispatcher.deliver(
      linkedRow(group, undefined, { targetSettings: { attachment: 'none' } }),
    )
    const sent = h.sends[0]?.notification
    expect(sent?.attachments ?? []).toEqual([])
    expect(sent?.memberAttachments?.[ONE_PICTURE.id] ?? []).toEqual([])
  })
})

describe('the picture that leads', () => {
  it('is the next camera when the primary has none, ahead of the footage', async () => {
    const h = await picturesHarness({
      targets: [SEVERAL],
      owners: ALL,
      missing: [OWNERS[101]],
      deps: { renderEventMedia: async () => ({ gif: Uint8Array.from([7, 7]), mp4: null }) },
    })
    await h.dispatcher.deliver(linkedRow(SEVERAL, undefined, { mediaGif: true }))
    const sent = h.sends[0]?.notification.attachments ?? []
    expect(sent.map((a) => a.mediaType)).toEqual(['image', 'gif', 'image'])
    expect(shippedOwners(h, sent)).toEqual([OWNERS[102], OWNERS[103]])
  })

  it('does not wait for a camera whose capture has already ended', async () => {
    let slept = 0
    const h = await picturesHarness({
      targets: [SEVERAL],
      owners: ALL,
      missing: [OWNERS[101]],
      deps: {
        stillSettled: () => true,
        sleep: async () => {
          slept += 1
        },
      },
    })
    await h.dispatcher.deliver(linkedRow(SEVERAL))
    expect(slept).toBe(0)
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([
      OWNERS[102],
      OWNERS[103],
    ])
  })
})

describe('the confirm check on one picture per camera', () => {
  const confirm = { prompt: 'Is anybody there?' }

  it('sends when any camera confirms, not only the first', async () => {
    const h = await picturesHarness({
      targets: [SEVERAL],
      owners: ALL,
      confirmed: (owner) => owner === OWNERS[102],
    })
    await h.dispatcher.deliver(linkedRow(SEVERAL, undefined, { confirm }))
    expect(h.sends).toHaveLength(1)
    expect(h.gateCalls.map((c) => h.ownerOf(c.image?.bytes))).toEqual([OWNERS[101], OWNERS[102]])
  })

  it('suppresses when no camera confirms', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: ALL, confirmed: () => false })
    await h.dispatcher.deliver(linkedRow(SEVERAL, undefined, { confirm }))
    expect(h.sends).toHaveLength(0)
    expect(h.gateCalls).toHaveLength(3)
  })
})

describe('a debug still', () => {
  it('replaces the picture of the member that takes one and joins the pictures of the other', async () => {
    const group = groupOf(SEVERAL, ONE_PICTURE)
    const h = await picturesHarness({ targets: [group, SEVERAL, ONE_PICTURE], owners: ALL })
    await h.dispatcher.deliver(
      linkedRow(group, undefined, { targetSettings: { debugTools: true } }),
    )
    const sent = h.sends[0]?.notification
    const names = (id: NcTargetRef): readonly (string | undefined)[] =>
      (sent?.memberAttachments?.[id.id] ?? []).map((a) => a.name)
    expect(names(ONE_PICTURE)).not.toContain('camera-102.jpg')
    expect(names(ONE_PICTURE)).toHaveLength(1)
  })
})
