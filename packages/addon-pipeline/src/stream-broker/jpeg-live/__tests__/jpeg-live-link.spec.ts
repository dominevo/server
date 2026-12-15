import { describe, expect, it } from 'vitest'

import { createJpegLiveGrantMinter } from '../jpeg-live-grant.js'
import {
  buildJpegLiveLinkUrl,
  parseVerifiedJpegLiveRequest,
  type JpegLiveLinkClaims,
} from '../jpeg-live-link.js'

const SECRET = 'a-secret-of-some-length'
const NOW = 1_800_000_000_000
const CLAIMS: JpegLiveLinkClaims = {
  deviceId: 101,
  slot: 'low',
  width: 320,
  fps: 2,
  liveIntent: false,
}

function link(claims: JpegLiveLinkClaims = CLAIMS, expMs = NOW + 120_000, secret = SECRET): string {
  const url = buildJpegLiveLinkUrl({
    routePrefix: '/addon/stream-broker/jpeg',
    claims,
    secret,
    expMs,
  })
  return url.replace('/addon/stream-broker/jpeg', '')
}

function parse(url: string, nowMs = NOW) {
  return parseVerifiedJpegLiveRequest({ url, secret: SECRET, nowMs })
}

describe('jpeg live link — signature and expiry', () => {
  it('round-trips the claims and the poller cursor', () => {
    const parsed = parse(`${link()}&after=42`)
    expect(parsed).toEqual({ claims: CLAIMS, after: 42 })
  })

  it('is root-relative and names the device', () => {
    const url = buildJpegLiveLinkUrl({
      routePrefix: '/addon/stream-broker/jpeg',
      claims: CLAIMS,
      secret: SECRET,
      expMs: NOW,
    })
    expect(url.startsWith('/addon/stream-broker/jpeg/101.jpg?')).toBe(true)
  })

  it('refuses an expired link', () => {
    expect(parse(link(CLAIMS, NOW - 1))).toBeNull()
  })

  it('refuses a link signed with another secret', () => {
    expect(parse(link(CLAIMS, NOW + 1000, 'another-secret-entirely'))).toBeNull()
  })

  it('refuses a wider picture than the one signed', () => {
    expect(parse(link().replace('w=320', 'w=960'))).toBeNull()
  })

  it('refuses another slot than the one signed', () => {
    expect(parse(link().replace('slot=low', 'slot=high'))).toBeNull()
  })

  it('refuses another device than the one signed', () => {
    expect(parse(link().replace('/101.jpg', '/102.jpg'))).toBeNull()
  })

  it('cannot be given live intent by its holder', () => {
    expect(parse(`${link()}&intent=1`)).toBeNull()
  })

  it('refuses a width off the ladder and an fps out of bounds before verifying', () => {
    expect(parse(link({ ...CLAIMS, width: 333 }))).toBeNull()
    expect(parse(link({ ...CLAIMS, fps: 30 }))).toBeNull()
  })

  it('refuses a missing signature', () => {
    expect(parse('/101.jpg?slot=low&w=320&fps=2')).toBeNull()
  })
})

describe('jpeg live grant minter', () => {
  const mint = createJpegLiveGrantMinter({
    secret: async () => SECRET,
    routePrefix: '/addon/stream-broker/jpeg',
    now: () => NOW,
  })

  it('snaps the width to the ladder, clamps fps and signs a link that verifies', async () => {
    const grant = await mint({ deviceId: 101, slot: 'low', width: 300, fps: 99 })
    expect(grant.width).toBe(320)
    expect(grant.fps).toBe(5)
    expect(grant.liveIntent).toBe(false)
    expect(grant.expiresAt).toBeGreaterThan(NOW)
    const parsed = parse(grant.url.replace('/addon/stream-broker/jpeg', ''))
    expect(parsed?.claims).toEqual({
      deviceId: 101,
      slot: 'low',
      width: 320,
      fps: 5,
      liveIntent: false,
    })
  })

  it('signs live intent into the link only when asked', async () => {
    const grant = await mint({ deviceId: 7, slot: 'low', width: 160, fps: 1, liveIntent: true })
    expect(grant.liveIntent).toBe(true)
    expect(parse(grant.url.replace('/addon/stream-broker/jpeg', ''))?.claims.liveIntent).toBe(true)
  })

  it('is byte-identical for a re-mint inside the expiry bucket', async () => {
    // Mid-bucket, so +1 s stays inside it (NOW + ttl sits exactly on an edge).
    const at = (nowMs: number) =>
      createJpegLiveGrantMinter({
        secret: async () => SECRET,
        routePrefix: '/addon/stream-broker/jpeg',
        now: () => nowMs,
      })
    const request = { deviceId: 1, slot: 'low', width: 320, fps: 2 } as const
    const a = await at(NOW + 10_000)(request)
    expect((await at(NOW + 11_000)(request)).url).toBe(a.url)
    expect((await at(NOW + 70_000)(request)).url).not.toBe(a.url)
  })

  it('refuses while the secret is not established', async () => {
    const noSecret = createJpegLiveGrantMinter({ secret: async () => null, routePrefix: '/x' })
    await expect(noSecret({ deviceId: 1, slot: 'low', width: 320, fps: 2 })).rejects.toThrow(
      /signing secret/,
    )
  })
})
