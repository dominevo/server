/**
 * What a minted token reaches of `user-management` (planning#1625).
 *
 * The methods that check or issue a credential are steps of a login the hub runs itself
 * (`auth.login`, `/api/oauth2/*`). They had no `auth`, so a token holding `category:system`, or
 * view and create on this capability, could call them on the router for ANY user: link itself to
 * somebody for good, read a password hash, guess second-factor codes with no limit.
 *
 * The token is minted by the real `auth.mintToken`, becomes a principal through the real verifier
 * and calls the routers the hub builds; the account links are signed by the real grants.
 *
 * Disarm: drop `internal: true` from one of the methods and its cases answer again.
 */
import {
  ADMIN_SCOPE,
  makeInMemoryRecords,
  METHOD_ACCESS_MAP,
  userManagementCapability,
  type CredentialScope,
} from '@dominevo/types'
import { buildCapRouters, type CapRouterServices } from '@dominevo/server/system'
import { TRPCError } from '@trpc/server'
import { describe, expect, it } from 'vitest'
import { createOauthGrants } from '../../../../../packages/system/src/builtins/local-auth/oauth-grants.js'
import type { OauthSession } from '../../../../../packages/system/src/builtins/local-auth/oauth-session-manager.js'
import { sessionHarness } from '../../auth/__tests__/session-test-harness.js'
import { createAuthLimiters } from '../../api/core/auth-limits.js'
import { createAuthRouter } from '../../api/core/auth.router.js'
import { createCapRouterPrimitives } from '../../api/trpc/cap-router-runtime.js'
import { createTrpcContext } from '../../api/trpc/trpc.context.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'

const REDIRECT = 'https://client.example/cb'
const LINK_SCOPES = [{ type: 'category', target: 'device', access: ['view', 'create'] }] as const

function memorySessions() {
  const rows = new Map<string, OauthSession>()
  return {
    rows,
    create: async (
      input: Parameters<typeof createOauthGrants>[1]['create'] extends (i: infer I) => unknown
        ? I
        : never,
    ): Promise<OauthSession> => {
      const row: OauthSession = {
        id: `link-${rows.size + 1}`,
        userId: input.userId,
        username: input.username,
        integrationId: input.integrationId,
        instanceId: input.instanceId ?? null,
        scopes: input.scopes,
        createdAt: Date.now(),
        lastUsedAt: null,
        lastUsedFrom: null,
        lastUsedClient: null,
        useCount: 0,
        revokedAt: null,
      }
      rows.set(row.id, row)
      return row
    },
    getById: async (id: string) => rows.get(id) ?? null,
  }
}

function prop(value: unknown, key: string): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? Reflect.get(value, key)
    : undefined
}

const refuse = (message = 'refused'): never => {
  throw new Error(message)
}

async function setup() {
  const h = sessionHarness([
    { id: 'u-root', username: 'root', isAdmin: true, password: 'pw-root-1' },
    { id: 'u-victim', username: 'victim', isAdmin: false, password: 'pw-victim-1' },
  ])
  const links = memorySessions()
  const grants = createOauthGrants(
    {
      signBridgeToken: async ({ claims, ttlSec }) => ({
        token: h.auth.signSsoBridgeToken(claims, ttlSec),
      }),
      verifyBridgeToken: async ({ token }) => h.auth.verifySsoBridgeToken(token),
    },
    links,
  )
  Object.assign(h.userManagement, grants, {
    verifyTotp: async (input: { code: string }) => ({ valid: input.code === '123456' }),
    setupTotp: async () => ({ secret: 'TOTP-SEED', otpauthUrl: 'otpauth://x?secret=TOTP-SEED' }),
    confirmTotp: async () => ({ success: true as const }),
  })

  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  const tokens = new CredentialTokenService(h.auth)
  tokens.bindKind(() => kind)
  const authRouter = createAuthRouter(
    h.auth,
    h.registry as never,
    null,
    undefined,
    undefined,
    null,
    { sessions: h.backing, limiters: createAuthLimiters(), credentialTokens: tokens },
  )
  const contextOf = (bearer: string) =>
    createTrpcContext(
      {
        headers: { authorization: `Bearer ${bearer}` },
        url: '/trpc/userManagement',
        socket: { remoteAddress: '192.0.2.20' },
      } as never,
      h.auth,
      h.addonRegistry as never,
      null,
      tokens,
    )

  const services: CapRouterServices = {
    getLocalProvider: (name) => (name === 'user-management' ? (h.userManagement as never) : null),
    remoteProxy: () => null,
    noProvider: refuse,
    noNodeRouting: refuse,
    badRequest: refuse,
  }
  const router = buildCapRouters(createCapRouterPrimitives(), services)['userManagement']

  const session = (
    await authRouter.createCaller({ user: null }).login({ username: 'root', password: 'pw-root-1' })
  ).token
  const root = authRouter.createCaller({ user: (await contextOf(session)).user })
  const mint = async (scopes: CredentialScope[]) => {
    const wide = scopes.includes(ADMIN_SCOPE)
    const proof = wide ? (await root.reauthenticate({ password: 'pw-root-1' })).reauthToken : null
    return (
      await root.mintToken({
        scopes,
        expiresIn: 3600,
        label: 'probe',
        ...(proof !== null ? { reauthToken: proof } : {}),
      })
    ).token
  }

  /** Call `userManagement.<method>` as `bearer`: the answer, or the code it was refused with. */
  const call = async (bearer: string, method: string, input: unknown): Promise<unknown> => {
    const createCaller = prop(router, 'createCaller')
    if (typeof createCaller !== 'function') throw new Error('not a router')
    const run = prop(createCaller(await contextOf(bearer)), method)
    if (typeof run !== 'function') return { refused: 'NOT_FOUND' }
    try {
      return { got: await run(input) }
    } catch (error: unknown) {
      if (error instanceof TRPCError) return { refused: error.code }
      throw error
    }
  }
  return { ...h, grants, links, mint, call, session }
}

const TOKENS: readonly { readonly holding: string; readonly scopes: CredentialScope[] }[] = [
  {
    holding: 'category:system view and create',
    scopes: [{ type: 'category', target: 'system', access: ['view', 'create'] }],
  },
  {
    holding: 'capability:user-management view and create',
    scopes: [{ type: 'capability', target: 'user-management', access: ['view', 'create'] }],
  },
  { holding: "'*'", scopes: [ADMIN_SCOPE] },
]

const CODE_INPUT = {
  integrationId: 'export-alexa',
  userId: 'u-victim',
  username: 'victim',
  scopes: LINK_SCOPES.map((s) => ({ ...s, access: [...s.access] })),
  redirectUri: REDIRECT,
  hubUrl: 'https://hub.example',
  refreshTtlSec: 'never' as const,
}
const NOT_ON_THE_ROUTER = { refused: 'NOT_FOUND' }

describe.each(TOKENS)('SECURITY: a token holding $holding', ({ scopes }) => {
  it('issues no account link for another user', async () => {
    const h = await setup()
    expect(await h.call(await h.mint(scopes), 'oauthIssueCode', CODE_INPUT)).toEqual(
      NOT_ON_THE_ROUTER,
    )
  })

  it('exchanges no code: no link row appears', async () => {
    const h = await setup()
    const { code } = await h.grants.oauthIssueCode(CODE_INPUT)
    const answer = await h.call(await h.mint(scopes), 'oauthExchangeCode', {
      code,
      redirectUri: REDIRECT,
    })
    expect(answer).toEqual(NOT_ON_THE_ROUTER)
    expect(h.links.rows.size).toBe(0)
  })

  it('refreshes no link', async () => {
    const h = await setup()
    const { code } = await h.grants.oauthIssueCode(CODE_INPUT)
    const pair = await h.grants.oauthExchangeCode({ code, redirectUri: REDIRECT })
    const answer = await h.call(await h.mint(scopes), 'oauthRefresh', {
      refreshToken: pair?.refreshToken ?? '',
    })
    expect(answer).toEqual(NOT_ON_THE_ROUTER)
  })

  it('checks no password and no second-factor code', async () => {
    const h = await setup()
    const token = await h.mint(scopes)
    expect(
      await h.call(token, 'validateCredentials', { username: 'victim', password: 'pw-victim-1' }),
    ).toEqual(NOT_ON_THE_ROUTER)
    expect(await h.call(token, 'verifyTotp', { userId: 'u-victim', code: '123456' })).toEqual(
      NOT_ON_THE_ROUTER,
    )
  })

  it('reads no second-factor secret and confirms none', async () => {
    const h = await setup()
    const token = await h.mint(scopes)
    expect(await h.call(token, 'setupTotp', { userId: 'u-victim' })).toEqual(NOT_ON_THE_ROUTER)
    expect(await h.call(token, 'confirmTotp', { userId: 'u-victim', code: '123456' })).toEqual(
      NOT_ON_THE_ROUTER,
    )
  })
})

describe('the rest of the capability', () => {
  it("SECURITY: resolving a link's access token to its person needs an administrator", async () => {
    const h = await setup()
    const { code } = await h.grants.oauthIssueCode(CODE_INPUT)
    const pair = await h.grants.oauthExchangeCode({ code, redirectUri: REDIRECT })
    const input = { token: pair?.accessToken ?? '' }
    for (const { scopes } of TOKENS.slice(0, 2)) {
      expect(await h.call(await h.mint(scopes), 'oauthVerifyAccessToken', input)).toEqual({
        refused: 'FORBIDDEN',
      })
    }
    expect(await h.call(h.session, 'oauthVerifyAccessToken', input)).toMatchObject({
      got: { userId: 'u-victim' },
    })
  })

  it('an administrator session still passes the gate of the admin methods', async () => {
    const h = await setup()
    expect(await h.call(h.session, 'getTotpStatus', { userId: 'u-victim' })).toEqual({
      got: { enabled: false, confirmedAt: null },
    })
  })

  it('SECURITY: every method on the router is behind the admin gate', () => {
    const open = Object.entries(METHOD_ACCESS_MAP)
      .filter(([, meta]) => meta.capName === 'user-management' && !meta.adminGate)
      .map(([path]) => path)
    expect(open).toEqual([])
  })

  it('SECURITY: no method answers a password hash, the in-process ones included', () => {
    const leaking = Object.entries(userManagementCapability.methods)
      .filter(([, method]) => JSON.stringify(outputKeys(method.output)).includes('passwordHash'))
      .map(([name]) => name)
    expect(leaking).toEqual([])
  })
})

/** Every object key a Zod output declares, at any depth. */
function outputKeys(schema: unknown): string[] {
  const shape = prop(schema, 'shape')
  const own =
    typeof shape === 'object' && shape !== null
      ? Object.entries(shape).flatMap(([key, value]) => [key, ...outputKeys(value)])
      : []
  const def = prop(prop(schema, '_zod'), 'def')
  return [...own, ...outputKeysOf(prop(def, 'innerType')), ...outputKeysOf(prop(def, 'element'))]
}
function outputKeysOf(schema: unknown): string[] {
  return schema === undefined ? [] : outputKeys(schema)
}
