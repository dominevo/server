import { describe, expect, it } from 'vitest'
import { confirmArtifact, fileThumbPath, type ActivityFile } from '../artifact-files.js'

const FILE: ActivityFile = {
  id: 'a1',
  kind: 'keyframe',
  mediaType: 'image',
  mime: 'image/jpeg',
  sizeBytes: 10,
  createdAt: 1,
  capturedAt: 2,
  deviceId: 3,
  downloadPath: '/api/artifacts/a1/bytes',
}

describe('confirmArtifact', () => {
  it('says found with the file, absent for a null artifact, and failed when the read throws or is malformed', async () => {
    expect(await confirmArtifact(async () => ({ artifact: FILE }), 'a1')).toEqual({
      state: 'found',
      file: FILE,
    })
    expect(await confirmArtifact(async () => ({ artifact: null }), 'a1')).toEqual({
      state: 'absent',
    })
    expect(
      await confirmArtifact(async () => {
        throw new Error('offline')
      }, 'a1'),
    ).toEqual({ state: 'failed' })
    expect(
      await confirmArtifact(
        async () => ({ artifact: null, making: { readyAtMs: 5, giveUpAtMs: 9 } }),
        'a1',
      ),
    ).toEqual({ state: 'making', giveUpAtMs: 9 })
    expect(await confirmArtifact(async () => ({ nonsense: true }), 'a1')).toEqual({
      state: 'failed',
    })
  })
})

describe('fileThumbPath', () => {
  it('uses the bytes of a still or gif, the poster of a clip, and nothing for audio or a clip without a poster', () => {
    expect(fileThumbPath(FILE)).toBe(FILE.downloadPath)
    expect(fileThumbPath({ ...FILE, mediaType: 'gif' })).toBe(FILE.downloadPath)
    expect(fileThumbPath({ ...FILE, mediaType: 'audio' })).toBeNull()
    expect(fileThumbPath({ ...FILE, mediaType: 'video' })).toBeNull()
    expect(fileThumbPath({ ...FILE, mediaType: 'video', posterArtifactId: 'p1' })).toContain('p1')
  })
})
