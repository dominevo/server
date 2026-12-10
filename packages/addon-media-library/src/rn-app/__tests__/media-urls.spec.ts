import { describe, expect, it } from 'vitest'
import {
  absoluteMediaPath,
  buildMediaUrls,
  linksNeedRemint,
  LINK_REMINT_MARGIN_MS,
  playsViaLinks,
} from '../media-urls.js'
import { parsePlaybackLinks } from '../media-model.js'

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

describe('playsViaLinks', () => {
  it('native keeps the authenticated path', () => {
    expect(playsViaLinks({ platform: 'ios', serverUrl: HUB, pageOrigin: null })).toBe(false)
  })
  it('same-origin web keeps the authenticated path (the session cookie authenticates the video)', () => {
    expect(playsViaLinks({ platform: 'web', serverUrl: HUB, pageOrigin: HUB })).toBe(false)
  })
  it('cross-origin web plays from signed links: its <video> can send no credential', () => {
    expect(
      playsViaLinks({ platform: 'web', serverUrl: HUB, pageOrigin: 'dominevo-viewer://app' }),
    ).toBe(true)
    expect(
      playsViaLinks({ platform: 'web', serverUrl: HUB, pageOrigin: 'https://other.example' }),
    ).toBe(true)
  })
  it('an unknown hub or page origin is not guessed to be cross-origin', () => {
    expect(
      playsViaLinks({ platform: 'web', serverUrl: null, pageOrigin: 'https://x.example' }),
    ).toBe(false)
    expect(playsViaLinks({ platform: 'web', serverUrl: HUB, pageOrigin: null })).toBe(false)
  })
})

describe('link re-mint and parsing', () => {
  it('asks for fresh links when the margin is not left', () => {
    expect(linksNeedRemint(1_000_000 + LINK_REMINT_MARGIN_MS + 1, 1_000_000)).toBe(false)
    expect(linksNeedRemint(1_000_000 + LINK_REMINT_MARGIN_MS - 1, 1_000_000)).toBe(true)
  })
  it('reads the hub answer, and refuses a shape that is not links', () => {
    expect(
      parsePlaybackLinks({ video: '/v?x', subtitles: { en: '/s?x', bad: 3 }, expiresAt: 5 }),
    ).toEqual({ video: '/v?x', subtitles: { en: '/s?x' }, expiresAt: 5 })
    expect(parsePlaybackLinks(null)).toBeNull()
    expect(parsePlaybackLinks({ subtitles: {}, expiresAt: 5 })).toBeNull()
  })
})
