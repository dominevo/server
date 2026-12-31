/**
 * The device credential with real parts: the REAL `CredentialTokenService` on in-memory records,
 * the REAL mint provider and the REAL verifier. `owners` is read on every call, so a spec changes
 * a person by writing to it.
 */
import { type IScopedLogger, makeInMemoryRecords } from '@dominevo/types'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'
import { createCredentialVerifier } from '../credential-verifier.js'
import { createDeviceCredentialProvider, type DeviceOwnerFacts } from '../device-credential.js'

export const T0 = 1_800_000_000_000

export async function credentialWorld(
  owners: Record<string, DeviceOwnerFacts | null>,
  logger?: IScopedLogger,
) {
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  const clock = { now: T0 }
  const tokens = new CredentialTokenService(
    { signCredentialToken: (claims) => `jwt:${claims.jti}:${claims.sub}` },
    null,
    () => clock.now,
  )
  tokens.bindKind(() => kind)
  const provider = createDeviceCredentialProvider({
    tokens,
    owner: async (id) => owners[id] ?? null,
    now: () => clock.now,
    ...(logger === undefined ? {} : { logger }),
  })
  const verifier = createCredentialVerifier({
    verifyJwt: () => {
      throw new Error('not a session')
    },
    verifyCredentialJwt: (token) => {
      const [, jti, sub] = token.split(':')
      if (jti === undefined || sub === undefined) throw new Error('malformed')
      return { kind: 'credential', sub, jti, scopes: ['*'] }
    },
    users: () => ({
      listUsers: async () =>
        Object.entries(owners).flatMap(([id, facts]) =>
          facts === null ? [] : [{ id, isAdmin: facts.isAdmin, scopes: [...facts.scopes] }],
        ),
    }),
    internal: () => null,
    tokenRows: () => tokens,
    now: () => clock.now,
    usage: { record: () => {} },
  })
  return { tokens, provider, verifier, clock, kind }
}
