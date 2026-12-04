import { describe, expect, it } from 'vitest'
import { absoluteMediaPath, buildMediaUrls, videoPlaybackSupported } from '../media-urls.js'

const HUB = 'https://hub.example:4443'

describe('buildMediaUrls', () => {
  const none = (): undefined => undefined
  it('joins a hub-relative path to the elected origin', () => {
    const urls = buildMediaUrls(HUB, true, none)
    expect(urls.resolve('/media/p/1.jpg')).toBe(`${HUB}/media/p/1.jpg`)
    expect(urls.headersFor(`${HUB}/x`)).toBeUndefined()
  })

  it('hands the kit credential through untouched', () => {
    const urls = buildMediaUrls(HUB, true, () => ({ Authorization: 'Bearer tok' }))
    expect(urls.headersFor(`${HUB}/x`)).toEqual({ Authorization: 'Bearer tok' })
  })

  it('never invents an address: a null path or a missing origin resolves to null', () => {
    const urls = buildMediaUrls(null, false, none)
    expect(urls.resolve(null)).toBeNull()
    expect(urls.resolve('/x')).toBeNull()
    expect(urls.settled).toBe(false)
  })

  it('absolute and data URLs pass through', () => {
    expect(absoluteMediaPath(HUB, 'https://img.example/a.jpg')).toBe('https://img.example/a.jpg')
    expect(absoluteMediaPath(null, 'data:image/png;base64,AA')).toBe('data:image/png;base64,AA')
  })
})

describe('videoPlaybackSupported', () => {
  it('native always plays', () => {
    expect(videoPlaybackSupported({ platform: 'ios', serverUrl: HUB, pageOrigin: null })).toBe(true)
  })
  it('same-origin web plays (the session cookie authenticates the video)', () => {
    expect(videoPlaybackSupported({ platform: 'web', serverUrl: HUB, pageOrigin: HUB })).toBe(true)
  })
  it('cross-origin web cannot authenticate a <video>, so it is refused explicitly', () => {
    expect(
      videoPlaybackSupported({
        platform: 'web',
        serverUrl: HUB,
        pageOrigin: 'https://other.example',
      }),
    ).toBe(false)
  })
})
