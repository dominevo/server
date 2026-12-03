import { describe, expect, it } from 'vitest'
import { pkceChallenge } from '../../core/auth/handoff-code.service.js'
import { SIGNIN_APPROVAL_TTL_MS, SignInApprovals } from '../signin-approvals.js'

/** The cross-device sign-in approval store (planning#895). */

const CHALLENGE = pkceChallenge('v'.repeat(64))

function boot(max?: number) {
  let at = 1_000_000
  const approvals = new SignInApprovals(() => at, max)
  const create = (over: { challengeToken?: string; codeChallenge?: string } = {}) =>
    approvals.create({
      userId: 'u-alice',
      username: 'alice',
      challengeToken: over.challengeToken ?? 'challenge-1',
      codeChallenge: over.codeChallenge ?? CHALLENGE,
      clientIp: '192.168.1.20',
      userAgent: 'Firefox on Linux',
    })
  return {
    approvals,
    create,
    advance: (ms: number) => {
      at += ms
    },
  }
}

describe('SignInApprovals', () => {
  it('shows the approver the request and a 6-character match code', () => {
    const { approvals, create } = boot()
    const made = create()
    expect(made.matchCode).toMatch(/^[A-Z2-9]{6}$/)
    expect(approvals.view(made.token)).toMatchObject({
      username: 'alice',
      clientIp: '192.168.1.20',
      userAgent: 'Firefox on Linux',
    })
    // The approver must TYPE the code from the PC: the page never shows it.
    expect(JSON.stringify(approvals.view(made.token))).not.toContain(made.matchCode)
  })

  it('stays pending, then hands the code to the one who holds the challenge, once', () => {
    const { approvals, create } = boot()
    const { token, matchCode } = create()
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'pending' })
    expect(approvals.approve(token, 'u-alice', matchCode, () => 'chc_abc')).toBe('approved')
    expect(approvals.poll(token, CHALLENGE)).toEqual({
      state: 'approved',
      code: 'chc_abc',
      userId: 'u-alice',
    })
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'expired' })
  })

  it('never yields the code to a poll without the PKCE challenge it was started with', () => {
    const { approvals, create } = boot()
    const { token, matchCode } = create()
    approvals.approve(token, 'u-alice', matchCode, () => 'chc_abc')
    expect(approvals.poll(token, pkceChallenge('w'.repeat(64)))).toEqual({ state: 'expired' })
    // the wrong guess did not burn it
    expect(approvals.poll(token, CHALLENGE)).toMatchObject({ state: 'approved', code: 'chc_abc' })
  })

  it('refuses an approval by a different user, never mints, and tells the PC `refused`', () => {
    const { approvals, create } = boot()
    const { token, matchCode } = create()
    let minted = 0
    expect(
      approvals.approve(token, 'u-mallory', matchCode, () => {
        minted += 1
        return 'chc_x'
      }),
    ).toBe('wrong-user')
    expect(minted).toBe(0)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
  })

  it('a wrong match code burns the request, never mints, and tells the PC `refused`', () => {
    const { approvals, create } = boot()
    const { token, matchCode } = create()
    let minted = 0
    const wrong = matchCode === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA'
    expect(
      approvals.approve(token, 'u-alice', wrong, () => {
        minted += 1
        return 'chc_x'
      }),
    ).toBe('wrong-code')
    expect(minted).toBe(0)
    // the right code afterwards finds nothing: the request is spent
    expect(approvals.checkMatch(token, matchCode)).toBe('unknown')
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
  })

  it('takes the code as typed: case and surrounding spaces do not matter', () => {
    const { approvals, create } = boot()
    const { token, matchCode } = create()
    expect(approvals.checkMatch(token, ` ${matchCode.toLowerCase()} `)).toBe('ok')
  })

  it('refuses a second approval', () => {
    const { approvals, create } = boot()
    const { token, matchCode } = create()
    let minted = 0
    const mint = () => `chc_${++minted}`
    expect(approvals.approve(token, 'u-alice', matchCode, mint)).toBe('approved')
    expect(approvals.approve(token, 'u-alice', matchCode, mint)).toBe('unknown')
    expect(minted).toBe(1)
  })

  it('a deny reaches the PC as `refused`', () => {
    const { approvals, create } = boot()
    const { token } = create()
    expect(approvals.refuse(token)).toBe(true)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
  })

  it('expires: poll says `expired`, the page and an approval find nothing', () => {
    const { approvals, create, advance } = boot()
    const { token, matchCode } = create()
    advance(SIGNIN_APPROVAL_TTL_MS + 1)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'expired' })
    expect(approvals.view(token)).toBeNull()
    expect(approvals.approve(token, 'u-alice', matchCode, () => 'chc_late')).toBe('unknown')
  })

  it('an unknown token is `expired` too (nothing to learn from a guess)', () => {
    const { approvals } = boot()
    expect(approvals.poll('nope', CHALLENGE)).toEqual({ state: 'expired' })
  })

  it('a new request for the same login challenge replaces the old one', () => {
    const { approvals, create } = boot()
    const first = create()
    const second = create()
    expect(approvals.view(first.token)).toBeNull()
    expect(approvals.view(second.token)).not.toBeNull()
    expect(approvals.pendingCount).toBe(1)
  })

  it('is bounded', () => {
    const { create } = boot(2)
    create({ challengeToken: 'a' })
    create({ challengeToken: 'b' })
    expect(() => create({ challengeToken: 'c' })).toThrow()
  })
})
