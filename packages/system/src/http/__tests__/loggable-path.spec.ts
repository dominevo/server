import { describe, expect, it } from 'vitest'
import { loggablePath } from '../loggable-path.js'

describe('what a log may say about an address', () => {
  it.each([
    ['/addon/media-transcode/stream/TOKEN/index.m3u8', '/addon/media-transcode/stream/...'],
    ['/addon/media-library/link/TOKEN?x=1', '/addon/media-library/link/...'],
    ['/addon/benchmark/files', '/addon/benchmark/files'],
    ['/api/upload?token=SECRET', '/api/upload'],
    [undefined, ''],
  ])('%s is logged as %s', (url, logged) => {
    expect(loggablePath(url)).toBe(logged)
  })
})
