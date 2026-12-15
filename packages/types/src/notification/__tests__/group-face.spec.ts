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
})
