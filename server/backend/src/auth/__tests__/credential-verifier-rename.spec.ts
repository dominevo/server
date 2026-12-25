/* eslint-disable @typescript-eslint/consistent-type-assertions -- test doubles cross typed service boundaries */
/**
 * planning#1014: a session is keyed by the user id, so a rename must not end it, and the
 * principal it yields carries the CURRENT username (the JWT's `username` claim is only a snapshot
 * from sign-in; `changeOwnPassword` and re-authentication look the account up by that name).
 *
 * Disarm: use the claim's `username` in `base` of `hubJwt` -> the principal keeps the old name.
 */
import { staticJwtSigningKey, UserManager, localAuthRecordKinds } from '@dominevo/server/system'
import { attachUserManagementInternal } from '@dominevo/server/system'
import type { UserManagementInternal } from '@dominevo/server/system'
import { makeInMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bindHubCredentialStores,
  createTrpcContext,
  type TrpcRequest,
} from '../../api/trpc/trpc.context.js'
import type { AddonRegistryService } from '../../core/addon/addon-registry.service.js'
import { AuthService } from '../../core/auth/auth.service.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'

async function setup() {
  const auth = new AuthService(
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('verifier-rename-spec-secret'),
  )
  const world = makeInMemoryRecords('hub')
  await world.records.declare(coreAuthRecordKinds)
  await world.records.declare(localAuthRecordKinds)
  const tokens = new CredentialTokenService(auth)
  tokens.bindKind(() => world.records.kind(coreAuthRecordKinds['credential-tokens']))
  const users = new UserManager({ usersKind: world.records.kind(localAuthRecordKinds.users) }, auth)
  const internal = {
    audit: { record: async () => {} },
  } as unknown as UserManagementInternal
  const provider = attachUserManagementInternal(
    { listUsers: async () => users.listAll() },
    internal,
  )
  const registry = {
    getPersistedAncestors: () => [],
    getPersistedType: () => null,
    getPersistedLocation: () => null,
    getPersistedAreaId: () => null,
    getPersistedAreas: () => [],
    getPersistedOwner: () => null,
    getPersistedGrantees: () => [],
    isPersistedDeviceAbsent: () => false,
    getPersistedDeviceList: () => [],
    getCapabilityRegistry: () => ({
      getSingleton: (name: string) => (name === 'user-management' ? provider : undefined),
    }),
  } as unknown as AddonRegistryService
  bindHubCredentialStores({ tokenRows: tokens })
  const principalFor = async (bearer: string) => {
    const req = {
      headers: { authorization: `Bearer ${bearer}` },
    } as unknown as TrpcRequest
    return (await createTrpcContext(req, auth, registry, null)).user
  }
  return { auth, tokens, users, principalFor }
}

afterEach(() => bindHubCredentialStores({ tokenRows: null }))

describe('a rename does not end a session', () => {
  it('the same JWT authenticates after the rename, as the same id under the new name', async () => {
    const h = await setup()
    const root = await h.users.create({
      username: 'admin',
      password: 'secret1',
      isAdmin: true,
      breakGlass: true,
    })
    const jwt = h.auth.signToken({
      userId: root.id,
      username: 'admin',
      isAdmin: true,
      allowedProviders: '*',
      allowedDevices: {},
      scopes: [],
    })
    expect((await h.principalFor(jwt))?.username).toBe('admin')
    await h.users.rename(root.id, 'boss', root.id)
    const after = await h.principalFor(jwt)
    expect(after?.id).toBe(root.id)
    expect(after?.username).toBe('boss')
    expect(after?.isAdmin).toBe(true)
  })
})
