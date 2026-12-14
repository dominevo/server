import { describe, expect, it } from 'vitest'
import type { GuestGrant } from '@dominevo/types'
import { backoffMs, decideGrant } from '../decide.js'
import { MIN, T0 } from './rig.js'

function grant(over: Partial<GuestGrant>): GuestGrant {
  return {
    grantId: 'g',
    deviceId: 7,
    userIndex: 3,
    name: 'Guest',
    startsAt: T0 + 10 * MIN,
    endsAt: T0 + 70 * MIN,
    state: 'scheduled',
    ...over,
  }
}

describe('decideGrant (state, now) -> action', () => {
  it('waits before the window', () => {
    expect(decideGrant(grant({}), T0)).toBeNull()
  })
  it('enables at the start', () => {
    expect(decideGrant(grant({}), T0 + 10 * MIN)).toEqual({ kind: 'enable' })
  })
  it('never enables a grant whose window is already over: it revokes', () => {
    expect(decideGrant(grant({}), T0 + 70 * MIN)).toEqual({ kind: 'revoke' })
  })
  it('leaves an active grant alone until its end, then revokes', () => {
    expect(decideGrant(grant({ state: 'active' }), T0 + 69 * MIN)).toBeNull()
    expect(decideGrant(grant({ state: 'active' }), T0 + 70 * MIN)).toEqual({ kind: 'revoke' })
  })
  it('retries a revoke-pending grant only once its backoff has passed', () => {
    const pending = grant({ state: 'revoke-pending', nextRevokeAt: T0 + 5 * MIN })
    expect(decideGrant(pending, T0 + 4 * MIN)).toBeNull()
    expect(decideGrant(pending, T0 + 5 * MIN)).toEqual({ kind: 'revoke' })
  })
  it('does nothing for a revoked grant', () => {
    expect(decideGrant(grant({ state: 'revoked' }), T0 + 999 * MIN)).toBeNull()
  })
  it('leaves a failed grant alone before its end, and keeps retrying it past the end', () => {
    expect(decideGrant(grant({ state: 'failed' }), T0 + 30 * MIN)).toBeNull()
    const failed = grant({ state: 'failed', nextRevokeAt: T0 + 100 * MIN })
    expect(decideGrant(failed, T0 + 99 * MIN)).toBeNull()
    expect(decideGrant(failed, T0 + 100 * MIN)).toEqual({ kind: 'revoke' })
  })
})

describe('backoffMs', () => {
  it('doubles from one minute and is capped', () => {
    expect(backoffMs(1)).toBe(MIN)
    expect(backoffMs(2)).toBe(2 * MIN)
    expect(backoffMs(3)).toBe(4 * MIN)
    expect(backoffMs(30)).toBe(15 * MIN)
  })
})
