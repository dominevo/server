import { userError } from '@dominevo/types'
/**
 * Pending cross-device sign-in approvals (planning#895).
 *
 * A passkey registered on the public domain cannot run on the LAN address the
 * person signed in at (WebAuthn never accepts an IP as RP ID). The password
 * step therefore parks a request here, and the person approves it by running
 * the passkey ceremony on the PUBLIC origin, on any device:
 *
 *  - the request is keyed by a one-shot token that travels in a QR code / link
 *    and mints nothing by itself;
 *  - it is bound to the pending, password-passed login challenge and to the
 *    PKCE challenge the asking screen sent: the handoff code an approval mints
 *    is handed out only to a poll that repeats that challenge, and redeems only
 *    with the verifier that never left the asking screen;
 *  - the approving passkey must belong to the SAME user as the login challenge;
 *  - it lives {@link SIGNIN_APPROVAL_TTL_MS}, an approval is spent once, the
 *    store is bounded.
 *
 * In-memory only: a hub restart means the person asks again.
 */
import * as crypto from 'node:crypto'

export const SIGNIN_APPROVAL_TTL_MS = 120_000
const DEFAULT_MAX_PENDING = 200

/** No 0/O/1/I: the match code is read from one screen and compared on another. */
const MATCH_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MATCH_LENGTH = 6

export interface SignInApprovalRequest {
  readonly userId: string
  readonly username: string
  /** The password-passed login challenge this request is bound to. */
  readonly challengeToken: string
  /** `base64url(sha256(verifier))` from the asking screen. */
  readonly codeChallenge: string
  readonly clientIp: string | null
  readonly userAgent: string | null
}

export interface SignInApprovalView {
  readonly username: string
  readonly clientIp: string | null
  readonly userAgent: string | null
}

export type SignInApprovalPoll =
  | { readonly state: 'pending' }
  | { readonly state: 'approved'; readonly code: string; readonly userId: string }
  | { readonly state: 'refused' }
  | { readonly state: 'expired' }

export type SignInApproveOutcome = 'approved' | 'wrong-user' | 'wrong-code' | 'unknown'

/** Outcome of checking the code the approver typed. */
export type SignInMatchOutcome = 'ok' | 'wrong-code' | 'unknown'

interface Entry extends SignInApprovalView {
  readonly matchCode: string
  readonly userId: string
  readonly challengeHash: string
  readonly codeChallenge: string
  readonly expiresAt: number
  state: 'pending' | 'approved' | 'refused'
  code: string | null
}

const sha256 = (value: string): string => crypto.createHash('sha256').update(value).digest('hex')

function sameDigest(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function newMatchCode(): string {
  let out = ''
  for (let i = 0; i < MATCH_LENGTH; i += 1) {
    out += MATCH_ALPHABET.charAt(crypto.randomInt(MATCH_ALPHABET.length))
  }
  return out
}

export class SignInApprovals {
  /** Keyed by SHA-256(token). */
  private readonly pending = new Map<string, Entry>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxPending: number = DEFAULT_MAX_PENDING,
  ) {}

  create(request: SignInApprovalRequest): {
    readonly token: string
    readonly matchCode: string
    readonly expiresAt: number
  } {
    this.prune()
    const challengeHash = sha256(request.challengeToken)
    // One open request per login challenge: asking again replaces the old link.
    for (const [key, entry] of this.pending) {
      if (entry.challengeHash === challengeHash) this.pending.delete(key)
    }
    if (this.pending.size >= this.maxPending) {
      throw userError(
        'server.signin-approvals-busy',
        undefined,
        'Too many pending sign-in approvals',
      )
    }
    const token = crypto.randomBytes(32).toString('base64url')
    const matchCode = newMatchCode()
    const expiresAt = this.now() + SIGNIN_APPROVAL_TTL_MS
    this.pending.set(sha256(token), {
      userId: request.userId,
      username: request.username,
      clientIp: request.clientIp,
      userAgent: request.userAgent,
      matchCode,
      challengeHash,
      codeChallenge: request.codeChallenge,
      expiresAt,
      state: 'pending',
      code: null,
    })
    return { token, matchCode, expiresAt }
  }

  /**
   * What the approval page shows; `null` unless the request is still open. The
   * match code is NOT part of it: the approver must read it off the asking
   * screen and type it ({@link checkMatch}), which is the anti-phishing step.
   */
  view(token: string): SignInApprovalView | null {
    const entry = this.open(token)
    if (entry === null) return null
    return { username: entry.username, clientIp: entry.clientIp, userAgent: entry.userAgent }
  }

  /**
   * The approver typed this code: constant-time compare against the one shown
   * on the asking screen. A wrong code burns the request (the asking screen
   * sees `refused`), so a link opened for someone else cannot be guessed at.
   */
  checkMatch(token: string, typed: string): SignInMatchOutcome {
    const entry = this.open(token)
    if (entry === null) return 'unknown'
    if (!sameDigest(sha256(entry.matchCode), sha256(typed.trim().toUpperCase()))) {
      entry.state = 'refused'
      return 'wrong-code'
    }
    return 'ok'
  }

  /**
   * Approve with the user whose passkey just verified and the code they typed.
   * `mint` runs only for the right user AND the right code on an open request,
   * and gets the PKCE challenge the code must be bound to, so nothing exists to
   * leak otherwise. A different user or a wrong code burns the request (the
   * asking screen sees `refused`).
   */
  approve(
    token: string,
    approverUserId: string,
    typedMatchCode: string,
    mint: (codeChallenge: string) => string,
  ): SignInApproveOutcome {
    const entry = this.open(token)
    if (entry === null) return 'unknown'
    if (this.checkMatch(token, typedMatchCode) === 'wrong-code') return 'wrong-code'
    if (entry.userId !== approverUserId) {
      entry.state = 'refused'
      return 'wrong-user'
    }
    entry.code = mint(entry.codeChallenge)
    entry.state = 'approved'
    return 'approved'
  }

  /** Deny. `false` when there was no open request. */
  refuse(token: string): boolean {
    const entry = this.open(token)
    if (entry === null) return false
    entry.state = 'refused'
    return true
  }

  /**
   * The asking screen's poll. It must repeat the PKCE challenge it started
   * with; a stranger holding only the token (or a guess) is told `expired`.
   * `approved` and `refused` are each delivered once.
   */
  poll(token: string, codeChallenge: string): SignInApprovalPoll {
    this.prune()
    const key = sha256(token)
    const entry = this.pending.get(key)
    if (entry === undefined || !sameDigest(sha256(entry.codeChallenge), sha256(codeChallenge))) {
      return { state: 'expired' }
    }
    if (entry.state === 'pending') return { state: 'pending' }
    this.pending.delete(key)
    if (entry.state === 'approved' && entry.code !== null) {
      return { state: 'approved', code: entry.code, userId: entry.userId }
    }
    return { state: 'refused' }
  }

  get pendingCount(): number {
    return this.pending.size
  }

  private open(token: string): Entry | null {
    this.prune()
    const entry = this.pending.get(sha256(token))
    return entry !== undefined && entry.state === 'pending' ? entry : null
  }

  private prune(): void {
    const at = this.now()
    for (const [key, entry] of this.pending) if (at > entry.expiresAt) this.pending.delete(key)
  }
}
