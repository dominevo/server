import { describe, expect, it } from 'vitest'
import { groupFaceOf } from '../notifier-group.js'

const group = (config: Record<string, unknown>) => ({ id: 'g1', name: 'Famiglia', config })

describe('groupFaceOf (planning#1259)', () => {
  it('reads the look a group stored', () => {
    expect(groupFaceOf(group({ glyph: 'camera', color: '#112233' }))).toEqual({
      id: 'g1',
      name: 'Famiglia',
      glyph: 'camera',
      color: '#112233',
    })
  })
  it('takes the default colour for a bad one when a glyph exists', () => {
    expect(groupFaceOf(group({ glyph: 'camera', color: 'red' }))).toEqual({
      id: 'g1',
      name: 'Famiglia',
      glyph: 'camera',
      color: '#3B82F6',
    })
  })
  it('has no face when neither a valid glyph nor an image is stored, a colour alone included', () => {
    expect(groupFaceOf(group({}))).toBeUndefined()
    expect(groupFaceOf(group({ color: '#112233' }))).toBeUndefined()
    expect(groupFaceOf(group({ glyph: 'nope', color: 'red' }))).toBeUndefined()
  })
  it('carries the artifact a group stored, and leaves a malformed, legacy or cleared one out (planning#1281)', () => {
    const image = {
      artifactId: `art_${'a'.repeat(22)}`,
      original: { artifactId: `art_${'b'.repeat(22)}`, crop: { x: 0, y: 0, size: 1 } },
    }
    expect(groupFaceOf(group({ glyph: 'camera', image }))).toMatchObject({
      image: { artifactId: image.artifactId },
    })
    expect(groupFaceOf(group({ image: { artifactId: 'not-an-artifact' } }))).toBeUndefined()
    expect(
      groupFaceOf(group({ image: { hash: 'a1b2c3d4e5f6', mime: 'image/png' } })),
    ).toBeUndefined()
    expect(groupFaceOf(group({ glyph: 'camera', image: null }))).not.toHaveProperty('image')
  })
})
