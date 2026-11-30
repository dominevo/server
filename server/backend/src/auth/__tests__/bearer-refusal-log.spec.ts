/**
 * A bearer that resolves to nobody used to leave `principal=anonymous` and no
 * reason. The verifier now logs ONE warn per distinct token naming why (expired,
 * bad signature, session ended, token not live) — never the token itself.
 */
import { describe, expect, it } from 'vitest'
import { createCredentialVerifier, type CredentialVerifierDeps } from '../credential-verifier.js'

interface Warn {
  readonly message: string
  readonly meta: Record<string, unknown>
}

function named(name: string, message: string, extra: Record<string, unknown> = {}): Error {
  const err = new Error(message)
  err.name = name
  return Object.assign(err, extra)
}

function verifierThrowing(
  error: Error,
  warns: Warn[],
  tokenRows: CredentialVerifierDeps['tokenRows'] = () => null,
) {
  return createCredentialVerifier({
    verifyJwt: () => {
      throw error
    },
    verifyCredentialJwt: () => {
      throw error
    },
    users: () => null,
    internal: () => null,
    tokenRows,
    logger: {
      warn: (message, options) => warns.push({ message, meta: options?.meta ?? {} }),
    },
  })
}

describe('a refused bearer says why', () => {
  it.each([
    [named('TokenExpiredError', 'jwt expired'), 'expired'],
    [named('JsonWebTokenError', 'invalid signature'), 'bad-signature'],
    [
      named('SessionRevokedError', 'Session is no longer valid (revoked)', {
        reason: 'revoked',
      }),
      'session-ended',
    ],
  ])('%s -> %s', async (error, reason) => {
    const warns: Warn[] = []
    const token = `secret-token-${reason}`
    const principal = await verifierThrowing(error, warns).verify(token)
    expect(principal).toBeNull()
    expect(warns).toHaveLength(1)
    expect(warns[0]?.meta['reason']).toBe(reason)
    expect(JSON.stringify(warns)).not.toContain(token)
  })

  it("a minted token's own verdict wins over the session verifier's audience refusal", async () => {
    const warns: Warn[] = []
    const verifier = createCredentialVerifier({
      verifyJwt: () => {
        throw new Error('A minted token is not a session credential')
      },
      verifyCredentialJwt: () => {
        throw named('TokenExpiredError', 'jwt expired')
      },
      users: () => null,
      internal: () => null,
      tokenRows: () => null,
      logger: { warn: (message, options) => warns.push({ message, meta: options?.meta ?? {} }) },
    })
    await verifier.verify('minted-expired-token')
    expect(warns[0]?.meta['reason']).toBe('expired')
  })

  it('logs once per token, so a client retrying cannot flood', async () => {
    const warns: Warn[] = []
    const verifier = verifierThrowing(named('TokenExpiredError', 'jwt expired'), warns)
    for (let i = 0; i < 5; i++) await verifier.verify('same-token-flood')
    expect(warns).toHaveLength(1)
    await verifier.verify('another-token-flood')
    expect(warns).toHaveLength(2)
  })

  it('an empty bearer is anonymous by design and logs nothing', async () => {
    const warns: Warn[] = []
    await verifierThrowing(named('TokenExpiredError', 'x'), warns).verify(null)
    expect(warns).toHaveLength(0)
  })
})
