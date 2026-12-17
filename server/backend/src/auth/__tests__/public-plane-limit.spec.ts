import { describe, expect, it } from 'vitest'

import { PUBLIC_PLANE_RATE, publicPlaneRefusal } from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'

describe('publicPlaneRefusal', () => {
  const rig = () => createRateLimiter({ windowMs: 60_000, max: 3 })

  it('counts a public plane per client address and refuses past the bucket', () => {
    const limiter = rig()
    const ask = (client: string) =>
      publicPlaneRefusal({ access: 'public', limiter, plane: 'broker/live-audio', client })
    expect([ask('1.2.3.4'), ask('1.2.3.4'), ask('1.2.3.4')]).toEqual([null, null, null])
    expect(ask('1.2.3.4')?.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(ask('5.6.7.8')).toBeNull()
  })

  it('is per plane', () => {
    const limiter = rig()
    for (let i = 0; i < 3; i += 1) {
      publicPlaneRefusal({ access: 'public', limiter, plane: 'a/x', client: '1.1.1.1' })
    }
    expect(
      publicPlaneRefusal({ access: 'public', limiter, plane: 'a/y', client: '1.1.1.1' }),
    ).toBeNull()
  })

  it('never limits a non-public plane (its credential has its own bucket) or an unknown client', () => {
    const limiter = rig()
    for (let i = 0; i < 10; i += 1) {
      expect(
        publicPlaneRefusal({ access: 'viewer', limiter, plane: 'a/x', client: '1.1.1.1' }),
      ).toBeNull()
      expect(
        publicPlaneRefusal({ access: 'public', limiter, plane: 'a/x', client: null }),
      ).toBeNull()
    }
  })

  it('allows ten requests a second per client', () => {
    expect(PUBLIC_PLANE_RATE.max / (PUBLIC_PLANE_RATE.windowMs / 1000)).toBe(10)
  })
})
