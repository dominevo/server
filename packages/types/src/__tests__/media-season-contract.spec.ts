import { describe, expect, it } from 'vitest'
import { MediaAbsentEpisodesSchema } from '../capabilities/media-library.cap.js'
import { METHOD_ACCESS_MAP } from '../generated/method-access-map.js'

describe('the season methods of the media library', () => {
  it('reads the answer of an addon that does not say which seasons are announced', () => {
    expect(MediaAbsentEpisodesSchema.parse({ episodes: [], seasons: [] }).announced).toEqual([])
  })

  it('keeps both cover methods for an administrator', () => {
    for (const method of ['listSeasonCovers', 'setSeasonCover'] as const) {
      expect(METHOD_ACCESS_MAP[`mediaLibrary.${method}`]).toMatchObject({
        role: 'admin',
        adminGate: true,
      })
    }
  })
})
