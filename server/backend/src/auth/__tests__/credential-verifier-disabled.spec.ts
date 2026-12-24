/* eslint-disable @typescript-eslint/consistent-type-assertions -- test doubles cross typed service boundaries */
/**
 * A disabled user is refused on the NEXT request after the write (planning#857 P3), not when the
 * verifier's memo expires. The directory is the REAL `UserManager` over real record kinds, so the
 * write that disables the user is the production one and the epoch it moves is the one the memo
 * reads; the verifier is the hub's real one through `createTrpcContext`, with the memos warm.
 *
 * Disarm checks:
 *   - drop the `cached.epoch === epoch` test from the users memo -> the disabled user is still
 *     served from the warm memo (a 5 s window) and authenticates;
 *   - drop the `disabled` refusal in `hubJwt` / `unifiedToken` -> a disabled user authenticates
 *     even with a cold memo.
 */
import { staticJwtSigningKey, UserManager, localAuthRecordKinds } from '@dominevo/server/system'
import { attachUserManagementInternal } from '@dominevo/server/system'
import type { UserManagementInternal } from '@dominevo/server/system'
import { makeInMemoryRecords, type TokenScope } from '@dominevo/types'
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

const VIEW_USERS: TokenScope = {
  type: 'capability',
  target: 'user-management',
  access: ['view'],
}
const DAY_MS = 86_400_000

async function setup() {
  const auth = new AuthService(
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('verifier-disabled-spec-secret'),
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

describe('a disabled user is refused on the next request', () => {
  it('SECURITY: a minted token authenticates, then stops the moment its subject is disabled', async () => {
    const h = await setup()
    const carol = await h.users.create({
      username: 'carol',
      password: 'secret1',
    })
    await h.users.update(carol.id, { scopes: [VIEW_USERS] })
    const { token } = await h.tokens.mint({
      subjectId: carol.id,
      createdBy: carol.id,
      label: 'ci',
      scopes: [VIEW_USERS],
      expiresAt: Date.now() + DAY_MS,
    })
    // Warm every memo with a request that succeeds.
    expect(await h.principalFor(token)).not.toBeNull()
    await h.users.setDisabled(carol.id, true, 'an-admin')
    expect(await h.principalFor(token)).toBeNull()
    await h.users.setDisabled(carol.id, false, 'an-admin')
    expect(await h.principalFor(token)).not.toBeNull()
  })

  it('SECURITY: a person session JWT is refused the moment its user is disabled, and so is an admin one', async () => {
    const h = await setup()
    const dan = await h.users.create({ username: 'dan', password: 'secret1' })
    const root = await h.users.create({
      username: 'root',
      password: 'secret1',
      isAdmin: true,
      breakGlass: true,
    })
    const jwtFor = (id: string, username: string, isAdmin: boolean) =>
      h.auth.signToken({
        userId: id,
        username,
        isAdmin,
        allowedProviders: '*',
        allowedDevices: {},
        scopes: [],
      })
    const danJwt = jwtFor(dan.id, 'dan', false)
    const rootJwt = jwtFor(root.id, 'root', true)
    expect((await h.principalFor(danJwt))?.id).toBe(dan.id)
    expect((await h.principalFor(rootJwt))?.isAdmin).toBe(true)
    await h.users.setDisabled(dan.id, true, root.id)
    expect(await h.principalFor(danJwt)).toBeNull()
    // A second admin disables the break-glass admin only when another exists: here it cannot.
    await expect(h.users.setDisabled(root.id, true, dan.id)).rejects.toThrow(/break-glass/)
    expect((await h.principalFor(rootJwt))?.isAdmin).toBe(true)
  })
})
