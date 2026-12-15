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
  it('leaves an unknown icon out and takes the default colour for a bad one', () => {
    expect(groupFaceOf(group({ glyph: 'nope', color: 'red' }))).toEqual({
      id: 'g1',
      name: 'Famiglia',
      color: '#3B82F6',
    })
  })
  it('carries the image a group stored, and leaves a malformed or cleared one out (planning#1281)', () => {
    const image = { hash: 'a1b2c3d4e5f6', mime: 'image/png' }
    expect(groupFaceOf(group({ glyph: 'camera', image }))).toMatchObject({ image })
    expect(
      groupFaceOf(group({ image: { hash: 'A1B2C3D4E5F6', mime: 'image/png' } })),
    ).not.toHaveProperty('image')
    expect(
      groupFaceOf(group({ image: { hash: 'a1b2c3d4e5f6', mime: 'image/gif' } })),
    ).not.toHaveProperty('image')
    expect(groupFaceOf(group({ image: null }))).not.toHaveProperty('image')
  })
})
