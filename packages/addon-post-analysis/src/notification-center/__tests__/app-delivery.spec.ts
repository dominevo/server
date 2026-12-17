/**
 * An app delivery names its media by delivery id (planning#1285 S3): no signed link and no
 * bytes leave in the notification, the owner and artifacts land in the index.
 *
 * Disarm: return the notification unchanged and "no signed link" fails; drop `register` and
 * the owner lookup misses.
 */
import { describe, expect, it, vi } from 'vitest'
import { nameMediaByDelivery } from '../app-delivery.js'
import { NcDeliveryIndex } from '../delivery-index.js'

const signed = (id: string): string =>
  `https://hub.example.com/addon/pa/nc-artifact/${id}?exp=1&sig=zz`

describe('nameMediaByDelivery', () => {
  it('replaces every media url by its delivery path, drops bytes, keeps other entries, and indexes it', () => {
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
          { mediaType: 'image' as const, url: signed('a1'), bytes: new Uint8Array(3) },
          { mediaType: 'gif' as const, url: signed('a2') },
          { mediaType: 'audio' as const },
          { mediaType: 'live-grant' as const, url: 'live/12/d1' },
        ],
      },
    })
    expect(out.attachments).toEqual([
      { mediaType: 'image', url: 'media/d1/still', sizeBytes: 3 },
      { mediaType: 'gif', url: 'media/d1/gif' },
      { mediaType: 'live-grant', url: 'live/12/d1' },
    ])
    expect(JSON.stringify(out)).not.toContain('sig=')
    expect(onLeftOut).toHaveBeenCalledWith('audio')
    const found = index.lookup('d1', 'ann')
    expect(found.ok && found.record.media).toEqual([
      { kind: 'still', artifactId: 'a1' },
      { kind: 'gif', artifactId: 'a2' },
    ])
    expect(index.lookup('d1', 'bob')).toMatchObject({ ok: false, reason: 'not-owner' })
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
          { mediaType: 'image' as const, url: signed('a1'), bytes: new Uint8Array(1234) },
          { mediaType: 'video' as const, url: signed('a2') },
        ],
      },
    })
    expect(out.attachments).toEqual([
      { mediaType: 'image', url: 'media/d2/still', sizeBytes: 1234 },
      { mediaType: 'video', url: 'media/d2/clip' },
    ])
  })
})
