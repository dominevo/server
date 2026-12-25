import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', () => ({ useCapClient: () => ({}) }))

import { readFaces } from '../group-looks.js'
import type { MuteScope } from '../groups-model.js'

const IMAGE = 'art_AAAAAAAAAAAAAAAAAAAAAA'
const phone = (deviceId: number) => ({ deviceId, name: `Phone ${deviceId}` })
const scope = (scopeId: string, face?: MuteScope['face']): MuteScope => ({
  scopeId,
  kind: 'group',
  name: scopeId,
  muted: false,
  mutedUntil: null,
  ...(face === undefined ? {} : { face }),
})

describe("the look of a house group, from the faces the hub lists for the person's phones", () => {
  it('reads the image, the glyph and the colour of the face', async () => {
    const looks = await readFaces({
      missing: ['house'],
      devices: [phone(1)],
      scopesOf: async () => [
        scope('house', { glyph: 'door', color: '#112233', image: { artifactId: IMAGE } }),
        scope('other', { glyph: 'car' }),
      ],
    })
    expect([...looks]).toEqual([['house', { glyph: 'door', color: '#112233', imageId: IMAGE }]])
  })

  it('asks the next phone only while a group is still unknown, and passes over one that does not answer', async () => {
    const asked: number[] = []
    const looks = await readFaces({
      missing: ['house'],
      devices: [phone(1), phone(2), phone(3)],
      scopesOf: async (id) => {
        asked.push(id)
        if (id === 1) throw new Error('offline')
        return [scope('house')]
      },
    })
    expect(asked).toEqual([1, 2])
    expect(looks.get('house')).toEqual({ glyph: null, color: null, imageId: null })
  })

  it('a group no phone is in stays unknown: no look is made up', async () => {
    const looks = await readFaces({
      missing: ['house'],
      devices: [phone(1)],
      scopesOf: async () => [],
    })
    expect(looks.has('house')).toBe(false)
  })
})
