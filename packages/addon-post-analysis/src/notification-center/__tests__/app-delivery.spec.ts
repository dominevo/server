/**
 * An app delivery names its media by hub artifact id (planning#1404): no link and no bytes leave
 * in the notification, the owner and artifacts land in the delivery index.
 *
 * Disarm: return the notification unchanged and "no bytes" fails; drop `register` and the owner
 * lookup misses.
 */
import { describe, expect, it, vi } from 'vitest'
import { nameMediaByDelivery } from '../app-delivery.js'
import { NcDeliveryIndex } from '../delivery-index.js'

const art = (c: string): string => `art_${c.repeat(22)}`

describe('nameMediaByDelivery', () => {
  it('names every media by its artifact id, drops bytes and urls, keeps other entries, and indexes it', () => {
    const index = new NcDeliveryIndex()
    const onLeftOut = vi.fn()
    const out = nameMediaByDelivery({
      deliveryId: 'd1',
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      index,
      onLeftOut,
      notification: {
        title: 't',
        attachments: [
          { mediaType: 'image' as const, artifactId: art('A'), bytes: new Uint8Array(3) },
          { mediaType: 'gif' as const, artifactId: art('B') },
          { mediaType: 'audio' as const },
          { mediaType: 'live-grant' as const, url: 'live/dlv_zzzzzzzzzzzzzzzzzzzzzz' },
        ],
      },
    })
    expect(out.attachments).toEqual([
      { mediaType: 'image', artifactId: art('A'), sizeBytes: 3 },
      { mediaType: 'gif', artifactId: art('B') },
      { mediaType: 'live-grant', url: 'live/dlv_zzzzzzzzzzzzzzzzzzzzzz' },
    ])
    expect(JSON.stringify(out)).not.toContain('http')
    expect(onLeftOut).toHaveBeenCalledWith('audio')
    const ref = index.refOf('d1') ?? ''
    expect(ref).toMatch(/^dlv_/)
    const found = index.lookup(ref, 'ann')
    expect(found.ok && found.record.media).toEqual([
      { kind: 'still', artifactId: art('A') },
      { kind: 'gif', artifactId: art('B') },
    ])
    expect(index.lookup(ref, 'bob')).toMatchObject({ ok: false, reason: 'not-owner' })
  })

  it('carries each media size when the bytes were in hand, and leaves it absent (never 0) when not (planning#1282)', () => {
    const out = nameMediaByDelivery({
      deliveryId: 'd2',
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      index: new NcDeliveryIndex(),
      onLeftOut: vi.fn(),
      notification: {
        attachments: [
          { mediaType: 'image' as const, artifactId: art('A'), bytes: new Uint8Array(1234) },
          { mediaType: 'video' as const, artifactId: art('B') },
        ],
      },
    })
    expect(out.attachments).toEqual([
      { mediaType: 'image', artifactId: art('A'), sizeBytes: 1234 },
      { mediaType: 'video', artifactId: art('B') },
    ])
  })

  it('says which picture repeats the content, so an app that draws it can do without (planning#1629)', () => {
    const out = nameMediaByDelivery({
      deliveryId: 'd3',
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      index: new NcDeliveryIndex(),
      onLeftOut: vi.fn(),
      notification: {
        attachments: [
          { mediaType: 'image' as const, artifactId: art('A'), undrawn: true as const },
          { mediaType: 'image' as const, artifactId: art('B') },
        ],
      },
    })
    expect(out.attachments).toEqual([
      { mediaType: 'image', artifactId: art('A'), undrawn: true },
      { mediaType: 'image', artifactId: art('B') },
    ])
  })

  it('leaves a media attachment with no stored artifact out, and says so', () => {
    const onLeftOut = vi.fn()
    const out = nameMediaByDelivery({
      deliveryId: 'd3',
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      index: new NcDeliveryIndex(),
      onLeftOut,
      notification: { attachments: [{ mediaType: 'image' as const, bytes: new Uint8Array(2) }] },
    })
    expect(out.attachments).toEqual([])
    expect(onLeftOut).toHaveBeenCalledWith('still')
  })
})
