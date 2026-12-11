/**
 * The one producer of a live-view grant (planning#971): mints the grant and builds the
 * signed exchange URL. Reused later by the NC "Live" media; nothing here is push-specific.
 *
 * Disarm: drop the https check -> the not-https case mints a grant.
 */
import { describe, expect, it } from 'vitest'
import { NcActionTokenRegistry, actionTtlMs, verifyActionSignature } from '../action-token.js'
import { LIVE_VIEW_GRANT_TTL_MS, mintLiveViewGrant } from '../live-view-grant.js'

const NOW = 5_000_000
const SECRET = 's3cret'

function setup(base: string | null) {
  const registry = new NcActionTokenRegistry(() => NOW)
  const mintUrl = async ({ id, expMs }: { id: string; expMs: number }) =>
    base === null ? null : `${base}/addon/pa/nc-action/${id}?exp=${expMs}&sig=${'x'.repeat(8)}`
  return { registry, mintUrl }
}

describe('mintLiveViewGrant', () => {
  it('registers a live-view grant and returns its exchange url', async () => {
    const { registry, mintUrl } = setup('https://hub.example.com')
    const out = await mintLiveViewGrant({
      registry,
      mintUrl,
      deviceId: 12,
      userId: 'u-alice',
      notificationId: 'n1',
      targetId: 't1',
      now: () => NOW,
    })
    if (!out.ok) throw new Error(out.reason)
    expect(out.expiresAt).toBe(NOW + LIVE_VIEW_GRANT_TTL_MS)
    expect(LIVE_VIEW_GRANT_TTL_MS).toBe(30 * 60_000)
    expect(actionTtlMs({ kind: 'live-view' })).toBe(LIVE_VIEW_GRANT_TTL_MS)
    expect(out.url).toContain(`/nc-action/${out.grantId}?exp=${out.expiresAt}`)
    const claim = registry.peek(out.grantId)
    expect(claim.ok && claim.grant).toMatchObject({
      kind: 'live-view',
      deviceId: 12,
      userId: 'u-alice',
      notificationId: 'n1',
    })
  })

  it('signs through the same convention the plane verifies', async () => {
    const { signActionToken } = await import('../action-token.js')
    const registry = new NcActionTokenRegistry(() => NOW)
    const out = await mintLiveViewGrant({
      registry,
      mintUrl: async ({ id, expMs }) =>
        `https://h.example.com/p/${id}?exp=${expMs}&sig=${signActionToken(SECRET, id, expMs)}`,
      deviceId: 1,
      userId: 'u',
      notificationId: 'n',
      now: () => NOW,
    })
    if (!out.ok) throw new Error(out.reason)
    const parsed = new URL(out.url)
    expect(
      verifyActionSignature({
        secret: SECRET,
        id: out.grantId,
        exp: Number(parsed.searchParams.get('exp')),
        sig: parsed.searchParams.get('sig') ?? '',
        nowMs: NOW,
      }),
    ).toBe(true)
  })

  it('names the reason and registers nothing when there is no public endpoint or it is not https', async () => {
    const none = setup(null)
    expect(
      await mintLiveViewGrant({
        ...none,
        deviceId: 1,
        userId: 'u',
        notificationId: 'n',
        now: () => NOW,
      }),
    ).toEqual({ ok: false, reason: 'no-public-endpoint' })
    const plain = setup('http://192.0.2.5:8080')
    expect(
      await mintLiveViewGrant({
        ...plain,
        deviceId: 1,
        userId: 'u',
        notificationId: 'n',
        now: () => NOW,
      }),
    ).toEqual({ ok: false, reason: 'not-https' })
    expect(plain.registry.liveCount).toBe(0)
  })
})
