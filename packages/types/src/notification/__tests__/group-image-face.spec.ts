/**
 * A group's look image on the artifact store (planning#1259 S2.3c): the face reads the new shape
 * first and the legacy `{hash, mime}` until S2.5b.
 *
 * Disarm: make `groupFaceOf` read only the legacy shape -> the artifact case has no face; drop the
 * legacy branch -> the three prod groups lose their image.
 */
import { describe, expect, it } from 'vitest'
import { faceImagePushRef } from '../buckets.js'
import { GroupLookSchema, groupFaceOf } from '../notifier-group.js'

const ORIGINAL = 'art_BBBBBBBBBBBBBBBBBBBBBB'
const DERIVED = 'art_AAAAAAAAAAAAAAAAAAAAAA'
const IMAGE = {
  artifactId: DERIVED,
  original: { artifactId: ORIGINAL, crop: { x: 0, y: 0, size: 1 } },
}

function group(config: Record<string, unknown>) {
  return { id: 'grp-1', name: 'Ops', config }
}

describe('groupFaceOf with an artifact image', () => {
  it('draws the derived square, with no glyph needed, and says artifact:<id>', () => {
    const face = groupFaceOf(group({ image: IMAGE }))
    expect(face?.image).toEqual({ artifactId: DERIVED })
    expect(face?.image && faceImagePushRef(face.image)).toBe(`artifact:${DERIVED}`)
  })

  it('keeps reading the legacy {hash, mime} image, which says asset:<hash>', () => {
    const face = groupFaceOf(group({ image: { hash: '0123456789ab', mime: 'image/png' } }))
    expect(face?.image && faceImagePushRef(face.image)).toBe('asset:0123456789ab')
  })

  it('has no face for a malformed image and no glyph', () => {
    expect(groupFaceOf(group({ image: { artifactId: 'nope' } }))).toBeUndefined()
  })

  it('a look accepts either shape', () => {
    expect(GroupLookSchema.safeParse({ image: IMAGE }).success).toBe(true)
    expect(
      GroupLookSchema.safeParse({ image: { hash: '0123456789ab', mime: 'image/png' } }).success,
    ).toBe(true)
  })
})
