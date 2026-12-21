import { describe, expect, it } from 'vitest'
import type { NcNotificationAttachment } from '../dispatcher.js'
import { toWireAttachment } from '../wire-attachment.js'

const ART = `art_${'C'.repeat(22)}`

describe('toWireAttachment', () => {
  it('keeps only the id, the mime, the name and the size of a stored picture', () => {
    const wire = toWireAttachment({
      mediaType: 'image',
      bytes: new Uint8Array([1, 2, 3]),
      artifactId: ART,
      mime: 'image/jpeg',
      name: 'still.jpg',
    })
    expect(wire).toEqual({
      mediaType: 'image',
      artifactId: ART,
      mime: 'image/jpeg',
      name: 'still.jpg',
      sizeBytes: 3,
    })
    expect('bytes' in wire).toBe(false)
    expect('url' in wire).toBe(false)
  })

  it('leaves an attachment with no stored body as it is', () => {
    const live: NcNotificationAttachment = { mediaType: 'live-grant', url: 'live/12/d1' }
    expect(toWireAttachment(live)).toBe(live)
    const bytesOnly: NcNotificationAttachment = {
      mediaType: 'image',
      bytes: new Uint8Array([1]),
    }
    expect(toWireAttachment(bytesOnly)).toBe(bytesOnly)
  })
})
