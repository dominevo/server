import { describe, expect, it } from 'vitest'
import {
  artifactThumbPath,
  NcGetArtifactAnswerSchema,
  siblingArtifactPath,
} from '../nc-artifact-thumb.js'

const base = { id: 'a1', downloadPath: '/addon/x/media/a1?sig=1' }

describe('artifactThumbPath', () => {
  it('draws an image or a gif as itself', () => {
    expect(artifactThumbPath({ ...base, mediaType: 'image' })).toBe(base.downloadPath)
    expect(artifactThumbPath({ ...base, mediaType: 'gif' })).toBe(base.downloadPath)
  })
  it('draws a video as its poster, and nothing without one', () => {
    expect(artifactThumbPath({ ...base, mediaType: 'video', posterArtifactId: 'p9' })).toBe(
      '/addon/x/media/p9',
    )
    expect(artifactThumbPath({ ...base, mediaType: 'video' })).toBeNull()
  })
  it('draws nothing for a row that is gone', () => {
    expect(artifactThumbPath(null)).toBeNull()
    expect(NcGetArtifactAnswerSchema.parse({ artifact: null }).artifact).toBeNull()
  })
  it('knows a file still being made, and reads the rest of an answer whose `making` it cannot', () => {
    const making = { readyAtMs: 1, giveUpAtMs: 2 }
    expect(NcGetArtifactAnswerSchema.parse({ artifact: null, making }).making).toEqual(making)
    const record = { ...base, mediaType: 'gif' }
    for (const wrong of [null, 'soon', { readyAtMs: 'x', giveUpAtMs: 2 }, { giveUpAtMs: -1 }]) {
      const read = NcGetArtifactAnswerSchema.parse({ artifact: record, making: wrong })
      expect(read).toEqual({ artifact: record, making: undefined })
    }
  })
  it('derives a sibling path without the query tail', () => {
    expect(siblingArtifactPath('/a/b/c?x=1', 'd')).toBe('/a/b/d')
    expect(siblingArtifactPath('c', 'd')).toBeNull()
    expect(siblingArtifactPath('/a/c', '')).toBeNull()
  })
})
