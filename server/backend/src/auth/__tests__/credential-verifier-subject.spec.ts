/* eslint-disable @typescript-eslint/consistent-type-assertions -- test doubles cross typed service boundaries */
/**
 * A credential never outlives — or outgrows — the person it acts for
 * (security review 2026-10-21):
 *
 *   - a non-admin's minted token is cut down to what its subject holds NOW,
 *     at every verify: an admin who narrows a user narrows the user's tokens
 *     (MEDIUM — the row's scopes used to apply whole);
 *   - an account link authenticates nobody once its subject is gone, or when
 *     it names nobody (CRITICAL follow-up — it used to skip the subject);
 *   - the user list behind those checks is read at most once per window, not
 *     once per request (LOW).
 *
 * Driven through the REAL `createTrpcContext`, the REAL AuthService signing
 * key and the REAL `CredentialTokenService`, so the tokens are the hub's own.
 *
 * Disarm checks:
 *   - drop `narrowedToSubject` (use `row.scopes`) → the narrowed rows keep
 *     `delete`, the emptied row authenticates;
 *   - drop the subject check in the integration branch → the deleted and the
 *     nameless account links authenticate;
 *   - drop the users memo → `listUsers` is read once per verify.
 */
import { attachUserManagementInternal, staticJwtSigningKey } from '@dominevo/server/system'
import type { UserManagementInternal } from '@dominevo/server/system'
import {
  DEVICE_EXTENSION_SCOPE,
  makeInMemoryRecords,
  type TokenScope,
  type UserScope,
} from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { LIVE_MEDIA_RATE, authorizeLiveMediaRequest } from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import { DEVICE_EXTENSION_GRANTS } from '../device-credential.js'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bindHubCredentialStores,
  createTrpcContext,
  hubCredentialVerifier,
  type TrpcRequest,
} from '../../api/trpc/trpc.context.js'
import type { AddonRegistryService } from '../../core/addon/addon-registry.service.js'
import { AuthService } from '../../core/auth/auth.service.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'

const VIEW_USERS: TokenScope = { type: 'capability', target: 'user-management', access: ['view'] }
const MANAGE_USERS: TokenScope = {
  type: 'capability',
  target: 'user-management',
  access: ['view', 'delete'],
}
const DAY_MS = 86_400_000

interface DirectoryUser {
  readonly id: string
  isAdmin: boolean
  scopes: UserScope[]
}

interface SpyLogger {
  info(message: string): void
  warn(message: string, options?: { meta?: Record<string, unknown> }): void
}

async function setup(users: DirectoryUser[], unreadable = false, logger: SpyLogger | null = null) {
  const auth = new AuthService(
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('verifier-subject-spec-secret'),
  )
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  const tokens = new CredentialTokenService(auth)
  tokens.bindKind(() => kind)
  let reads = 0
  const internal = { audit: { record: async () => {} } } as unknown as UserManagementInternal
  const userManagement = attachUserManagementInternal(
    {
      listUsers: async () => {
        reads += 1
        if (unreadable) throw new Error('directory unavailable')
        return users
      },
    },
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
      getSingleton: (name: string) => (name === 'user-management' ? userManagement : undefined),
    }),
  } as unknown as AddonRegistryService
  bindHubCredentialStores({ tokenRows: tokens })
  const principalFor = async (bearer: string) => {
    const req = { headers: { authorization: `Bearer ${bearer}` } } as unknown as TrpcRequest
    return (await createTrpcContext(req, auth, registry, logger)).user
  }
  /** The principal the DATA-PLANE gate reads: the verifier itself, not the tRPC agent. */
  const verifiedPrincipalFor = async (bearer: string) =>
    hubCredentialVerifier({ authService: auth, addonRegistry: registry, logger: null }).verify(
      bearer,
      {},
    )
  return { auth, tokens, principalFor, verifiedPrincipalFor, reads: () => reads }
}

afterEach(() => bindHubCredentialStores({ tokenRows: null }))

describe('a minted token never outgrows its non-admin subject', () => {
  it('SECURITY: narrowing the user narrows the token at the next verify', async () => {
    const carol: DirectoryUser = { id: 'u-carol', isAdmin: false, scopes: [VIEW_USERS] }
    const h = await setup([carol])
    const { token } = await h.tokens.mint({
      subjectId: 'u-carol',
      createdBy: 'u-carol',
      label: 'ci',
      // What carol held when she minted it, before an admin narrowed her.
      scopes: [MANAGE_USERS],
      expiresAt: Date.now() + DAY_MS,
    })
    expect((await h.principalFor(token))?.scopes).toEqual([VIEW_USERS])
  })

  it('SECURITY: a user narrowed to nothing the token names has a token that authenticates nobody', async () => {
    const dave: DirectoryUser = { id: 'u-dave', isAdmin: false, scopes: [] }
    const h = await setup([dave])
    const { token } = await h.tokens.mint({
      subjectId: 'u-dave',
      createdBy: 'u-dave',
      label: 'ci',
      scopes: [MANAGE_USERS],
      expiresAt: Date.now() + DAY_MS,
    })
    expect(await h.principalFor(token)).toBeNull()
  })

  it('a share link keeps only the cameras its non-admin subject can still view', async () => {
    const erin: DirectoryUser = {
      id: 'u-erin',
      isAdmin: false,
      scopes: [{ type: 'device', selector: { kind: 'ids', ids: [5] }, access: ['view'] }],
    }
    const h = await setup([erin])
    const { token } = await h.tokens.mint({
      subjectId: 'u-erin',
      createdBy: 'u-erin',
      label: 'wall',
      scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [5, 7] } }],
      expiresAt: null,
    })
    expect((await h.principalFor(token))?.scopes).toEqual([
      { type: 'share-view', grant: { kind: 'grid-view', deviceIds: [5] } },
    ])
  })

  it('SECURITY: a token whose subject was deleted authenticates nobody (no cascade needed)', async () => {
    const users: DirectoryUser[] = [{ id: 'u-gina', isAdmin: true, scopes: [] }]
    const h = await setup(users)
    const { token } = await h.tokens.mint({
      subjectId: 'u-gina',
      createdBy: 'u-gina',
      label: 'ops',
      scopes: ['*'],
      expiresAt: Date.now() + DAY_MS,
    })
    users.splice(0, 1)
    expect(await h.principalFor(token)).toBeNull()
  })

  it('an admin subject’s token is never narrowed', async () => {
    const root: DirectoryUser = { id: 'u-root2', isAdmin: true, scopes: [] }
    const h = await setup([root])
    const { token } = await h.tokens.mint({
      subjectId: 'u-root2',
      createdBy: 'u-root2',
      label: 'ci',
      scopes: [MANAGE_USERS],
      expiresAt: Date.now() + DAY_MS,
    })
    expect((await h.principalFor(token))?.scopes).toEqual([MANAGE_USERS])
  })
})

describe('a legacy viewer row on the live user row is dropped loudly too', () => {
  it('a minted token whose subject still stores a viewer row warns with the subject id', async () => {
    const warns: Record<string, unknown>[] = []
    const legacy: unknown = { type: 'viewer', allow: '*', block: [], features: [] }
    const stored = [VIEW_USERS, legacy].filter(
      (r): r is TokenScope => typeof r === 'object' && r !== null,
    )
    const h = await setup([{ id: 'u-live', isAdmin: false, scopes: stored }], false, {
      info: () => {},
      warn: (_message, o) => warns.push(o?.meta ?? {}),
    })
    const { token } = await h.tokens.mint({
      subjectId: 'u-live',
      createdBy: 'u-live',
      label: 'ci',
      scopes: [VIEW_USERS],
      expiresAt: Date.now() + DAY_MS,
    })
    expect((await h.principalFor(token))?.scopes).toEqual([VIEW_USERS])
    expect(warns.some((m) => m['subjectId'] === 'u-live')).toBe(true)
  })
})

describe('an account link authenticates only for a user that exists', () => {
  const link = (auth: AuthService, userId: string) =>
    auth.signSsoBridgeToken({
      provider: 'oauth-access',
      userId,
      username: userId,
      isAdmin: false,
      scopes: [VIEW_USERS],
      sessionId: `oa-${userId}`,
    })

  it('control: a live user’s link authenticates with its grant', async () => {
    const h = await setup([{ id: 'u-frank', isAdmin: false, scopes: [] }])
    expect(await h.principalFor(link(h.auth, 'u-frank'))).toMatchObject({
      id: 'u-frank',
      scopes: [VIEW_USERS],
    })
  })

  it('a legacy viewer row in the claims is dropped LOUDLY: a warn names the subject', async () => {
    const warns: Record<string, unknown>[] = []
    const h = await setup([{ id: 'u-old', isAdmin: false, scopes: [] }], false, {
      info: () => {},
      warn: (_message, o) => warns.push(o?.meta ?? {}),
    })
    const legacy: unknown = { type: 'viewer', allow: '*', block: [], features: [] }
    const rows = [VIEW_USERS, legacy].filter(
      (r): r is TokenScope => typeof r === 'object' && r !== null,
    )
    const token = h.auth.signSsoBridgeToken({
      provider: 'oauth-access',
      userId: 'u-old',
      username: 'u-old',
      isAdmin: false,
      scopes: rows,
      sessionId: 'oa-old',
    })
    expect(await h.principalFor(token)).toMatchObject({ scopes: [VIEW_USERS] })
    expect(warns.some((m) => m['subjectId'] === 'u-old')).toBe(true)
  })

  it('SECURITY: a link whose user was deleted authenticates nobody', async () => {
    const h = await setup([{ id: 'u-frank', isAdmin: false, scopes: [] }])
    expect(await h.principalFor(link(h.auth, 'u-gone'))).toBeNull()
  })

  it('SECURITY: a link that names nobody (empty userId) authenticates nobody', async () => {
    const h = await setup([{ id: '', isAdmin: false, scopes: [] }])
    expect(await h.principalFor(link(h.auth, ''))).toBeNull()
  })
})

describe('the subject checks read the user list once per window', () => {
  it('ten token verifies cost one user-list read', async () => {
    const h = await setup([{ id: 'u-root3', isAdmin: true, scopes: [] }])
    const { token } = await h.tokens.mint({
      subjectId: 'u-root3',
      createdBy: 'u-root3',
      label: 'ops',
      scopes: ['*'],
      expiresAt: Date.now() + DAY_MS,
    })
    for (let i = 0; i < 10; i += 1) expect(await h.principalFor(token)).not.toBeNull()
    expect(h.reads()).toBe(1)
  })
})

describe('a login session never outlives its admin role (planning#857)', () => {
  const sessionFor = (h: Awaited<ReturnType<typeof setup>>, userId: string) =>
    h.auth.signToken({
      userId,
      username: userId,
      isAdmin: true,
      allowedProviders: '*',
      allowedDevices: {},
    })

  it('SECURITY: an admin demoted since login is a viewer at the next verify, not at token expiry', async () => {
    const demoted: DirectoryUser = { id: 'u-demoted', isAdmin: false, scopes: [VIEW_USERS] }
    const h = await setup([demoted])
    const principal = await h.principalFor(sessionFor(h, 'u-demoted'))
    expect(principal?.isAdmin).toBe(false)
    expect(principal?.scopes).not.toContain('*')
  })

  it('SECURITY: an admin deleted since login is no admin at the next verify', async () => {
    const h = await setup([{ id: 'u-other', isAdmin: true, scopes: [] }])
    const principal = await h.principalFor(sessionFor(h, 'u-gone'))
    expect(principal?.isAdmin ?? false).toBe(false)
    expect(principal?.scopes ?? []).not.toContain('*')
  })

  it('an unreadable directory keeps the signed claim on purpose (fail-open: a hiccup must not lock every admin out of the UI that repairs it)', async () => {
    const h = await setup([], true)
    const principal = await h.principalFor(sessionFor(h, 'u-any'))
    expect(principal?.isAdmin).toBe(true)
  })

  it('a still-admin session stays admin', async () => {
    const root: DirectoryUser = { id: 'u-still', isAdmin: true, scopes: [] }
    const h = await setup([root])
    const principal = await h.principalFor(sessionFor(h, 'u-still'))
    expect(principal?.isAdmin).toBe(true)
    expect(principal?.scopes).toContain('*')
  })
})

describe('a phone push credential watches what its owner watches (planning#1282, D3)', () => {
  const lookup: DeviceScopeLookup = {
    getAncestors: () => [],
    getType: (id) => (id === 5 || id === 6 ? 'camera' : null),
    getLocation: () => null,
  }
  /** The scopes an EXISTING credential carries: the extension scope and the stored grants, no live view. */
  const STORED = [DEVICE_EXTENSION_SCOPE, ...DEVICE_EXTENSION_GRANTS]

  const gate = (
    principal: NonNullable<
      Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['verifiedPrincipalFor']>>
    >,
    deviceId: number,
  ) =>
    authorizeLiveMediaRequest({
      principal,
      rest: `/${String(deviceId)}/frame`,
      lookup,
      limiter: createRateLimiter(LIVE_MEDIA_RATE),
      logger: { warn: () => undefined },
      addonId: 'stream-broker',
    })

  async function pushPrincipal(owner: DirectoryUser, binding: number | undefined) {
    const h = await setup([owner])
    const { token } = await h.tokens.mint({
      subjectId: owner.id,
      createdBy: 'device-credential',
      label: 'push device 6608',
      scopes: STORED,
      expiresAt: Date.now() + DAY_MS,
      ...(binding !== undefined ? { deviceBinding: binding } : {}),
    })
    const principal = await h.verifiedPrincipalFor(token)
    if (principal === null) throw new Error('the credential did not authenticate')
    return principal
  }

  const FRIDA: DirectoryUser = {
    id: 'u-frida',
    isAdmin: false,
    scopes: [{ type: 'grants', items: [{ kind: 'device', deviceId: 5 }] }],
  }

  it('serves a camera its user may watch and refuses one the user may not', async () => {
    const principal = await pushPrincipal(FRIDA, 6608)
    expect(gate(principal, 5)).toEqual({ ok: true, deviceId: 5 })
    expect(gate(principal, 6)).toEqual({ ok: false, status: 404 })
  })

  it('follows the user: another owner, another cameras, the same stored credential shape', async () => {
    const gina: DirectoryUser = {
      id: 'u-gina-push',
      isAdmin: false,
      scopes: [{ type: 'grants', items: [{ kind: 'device', deviceId: 6 }] }],
    }
    const principal = await pushPrincipal(gina, 6609)
    expect(gate(principal, 5).ok).toBe(false)
    expect(gate(principal, 6).ok).toBe(true)
  })

  it('serves an admin owner every camera', async () => {
    const principal = await pushPrincipal({ id: 'u-root3', isAdmin: true, scopes: [] }, 6608)
    expect(gate(principal, 5).ok).toBe(true)
    expect(gate(principal, 6).ok).toBe(true)
  })

  it('a token that is not a device credential gets no live-view reach from its owner', async () => {
    const principal = await pushPrincipal(FRIDA, undefined)
    expect(gate(principal, 5)).toEqual({ ok: false, status: 404 })
  })
})
