import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'

import { guardPublicPlane, PUBLIC_PLANE_FAILURE_RATE } from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'

class FakeResponse extends EventEmitter {
  statusCode = 200
  finishWith(status: number): void {
    this.statusCode = status
    this.emit('finish')
  }
}

describe('guardPublicPlane', () => {
  const limiter = () => createRateLimiter({ windowMs: 60_000, max: 3 })
  /** One request: the guard, then the plane's answer. Returns the up-front refusal. */
  const request = (
    l: ReturnType<typeof limiter>,
    status: number,
    over: { access?: string; client?: string | null; plane?: string } = {},
  ) => {
    const response = new FakeResponse()
    const refusal = guardPublicPlane({
      access: over.access ?? 'public',
      limiter: l,
      plane: over.plane ?? 'broker/live-audio',
      client: over.client === undefined ? '1.2.3.4' : over.client,
      response,
    })
    if (refusal === null) response.finishWith(status)
    return refusal
  }

  it('never limits successful requests, however many', () => {
    const l = limiter()
    for (let i = 0; i < 500; i += 1) expect(request(l, 200)).toBeNull()
  })

  it('does not charge 429 or 5xx answers', () => {
    const l = limiter()
    for (let i = 0; i < 20; i += 1) {
      expect(request(l, 429)).toBeNull()
      expect(request(l, 503)).toBeNull()
    }
  })

  it('charges 401/403/404/410 and refuses once the failure bucket is spent', () => {
    const l = limiter()
    for (const status of [401, 403, 404]) expect(request(l, status)).toBeNull()
    expect(request(l, 200)?.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(request(l, 410, { client: '5.6.7.8' })).toBeNull()
  })

  it('counts per plane', () => {
    const l = limiter()
    for (let i = 0; i < 3; i += 1) request(l, 404, { plane: 'a/x' })
    expect(request(l, 200, { plane: 'a/y' })).toBeNull()
  })

  it('never limits a non-public plane or an unknown client', () => {
    const l = limiter()
    for (let i = 0; i < 10; i += 1) {
      expect(request(l, 404, { access: 'viewer' })).toBeNull()
      expect(request(l, 404, { client: null })).toBeNull()
    }
  })

  it('allows a failure a second', () => {
    expect(PUBLIC_PLANE_FAILURE_RATE.max).toBe(60)
  })
})
