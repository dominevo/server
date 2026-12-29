/**
 * Who reaches the chat, asked of the hub's gate and the addon's handler TOGETHER (planning#1563):
 * the real verifier, the real scope matcher, the header writer, the real proxy and the real handler
 * over sockets. Alone each half looks right: the gate admits a token scoped to an addon's routes on
 * purpose, and the handler can only believe what the hub writes.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type {
  CapCaller,
  CredentialScope,
  CredentialTokenClaims,
  GrantItem,
  IScopedLogger,
  TokenPayload,
  UserScope,
} from '@dominevo/types'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ChatPlaneDeps,
  chatPlaneOptions,
} from '../../../../../../packages/addon-ai/src/assist/chat-plane.js'
import { isPersonHere } from '../../../../../../packages/addon-ai/src/assist/may-use.js'
import { proxyToUpstream } from '../../../../../../packages/system/src/http/reverse-proxy.js'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { authorizeAddonBearer } from '../../../auth/addon-route-auth.js'
import {
  createCredentialVerifier,
  type VerifiedTokenRow,
} from '../../../auth/credential-verifier.js'
import { callerHeadersOf } from '../caller-headers.js'

const log: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn().mockReturnThis(),
  withTags: vi.fn().mockReturnThis(),
}

const grants = (items: GrantItem[]): UserScope => ({ type: 'grants', items })
const WITH_FEATURE = grants([{ kind: 'feature', featureId: 'ai.assist', effect: 'grant' }])
const WITHOUT_FEATURE = grants([{ kind: 'feature', featureId: 'ai.assist', effect: 'revoke' }])
const ROUTES: CredentialScope = { type: 'addon-routes', access: ['view', 'create'] }
const ADDON_AI: CredentialScope = { type: 'addon', target: 'ai', access: ['create'] }

const session = (userId: string, isAdmin: boolean): TokenPayload => ({
  userId,
  username: userId,
  isAdmin,
  sid: `s-${userId}`,
  exp: 4_000_000_000,
  allowedProviders: '*',
  allowedDevices: {},
})
const SESSIONS: Readonly<Record<string, TokenPayload>> = {
  'jwt-admin': session('u-admin', true),
  'jwt-ann': session('u-ann', false),
  'jwt-bob': session('u-bob', false),
}
const ROWS: Readonly<Record<string, VerifiedTokenRow>> = {
  'jti-routes-000000': { id: 't-1', subjectId: 'u-admin', label: 'routes', scopes: [ROUTES] },
  'jti-admin-0000000': { id: 't-3', subjectId: 'u-admin', label: 'all', scopes: ['*'] },
  'jti-addon-0000000': { id: 't-2', subjectId: 'u-admin', label: 'addon', scopes: [ADDON_AI] },
}
const TOKENS: Readonly<Record<string, CredentialTokenClaims>> = {
  'tok-routes': { kind: 'credential', sub: 'u-admin', jti: 'jti-routes-000000', scopes: [ROUTES] },
  'tok-admin': { kind: 'credential', sub: 'u-admin', jti: 'jti-admin-0000000', scopes: ['*'] },
  'tok-addon': { kind: 'credential', sub: 'u-admin', jti: 'jti-addon-0000000', scopes: [ADDON_AI] },
}

const users = {
  listUsers: async () => [
    { id: 'u-admin', isAdmin: true, scopes: [] },
    { id: 'u-ann', isAdmin: false, scopes: [WITH_FEATURE] },
    { id: 'u-bob', isAdmin: false, scopes: [WITHOUT_FEATURE] },
  ],
}

function claimed<T>(from: Readonly<Record<string, T>>, token: string): T {
  const claims = from[token]
  if (claims === undefined) throw new Error('invalid signature')
  return claims
}

const verifier = createCredentialVerifier({
  verifyJwt: (token) => claimed(SESSIONS, token),
  verifyCredentialJwt: (token) => claimed(TOKENS, token),
  users: () => users,
  internal: () => null,
  deviceScopeLookup: { getAncestors: () => [], getType: () => null, getLocation: () => null },
  tokenRows: () => ({ lookupLive: async (jti) => ROWS[jti] ?? null }),
})

const closers: Array<() => Promise<void>> = []
beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.()
  removePolicy()
})

function portOf(server: Server): number {
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return address.port
}

/** The hub's data-plane branch in front of the addon's chat; `reached` is who the runner was given. */
async function hub(): Promise<{ readonly url: string; readonly reached: CapCaller[] }> {
  const reached: CapCaller[] = []
  const runner: ChatPlaneDeps['runner'] = {
    chat: async ({ caller }) => {
      reached.push(caller)
      return { status: 'busy' }
    },
  }
  const plane = chatPlaneOptions({ runner, logger: log })
  const { access } = plane
  if (access === undefined || access === 'public') throw new Error('the chat plane asks nobody')
  const upstream = createServer((req, res) => void plane.handler(req, res))
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        upstream.closeAllConnections()
        upstream.close(() => resolve())
      }),
  )
  const fastify = Fastify({ forceCloseConnections: true })
  fastify.addContentTypeParser('multipart/form-data', (_req, _body, done) => done(null))
  fastify.post('/addon/ai/chat', async (request, reply) => {
    const auth = await authorizeAddonBearer({
      bearer: (request.headers.authorization ?? '').replace('Bearer ', ''),
      verifier,
      target: {
        addonId: 'ai',
        method: 'POST',
        access,
        ...(plane.feature !== undefined ? { feature: plane.feature } : {}),
      },
      logger: log,
    })
    if (!auth.ok) return reply.status(auth.status).send({ error: auth.error })
    reply.hijack()
    proxyToUpstream({
      baseUrl: `http://127.0.0.1:${String(portOf(upstream))}`,
      principalHeaders: callerHeadersOf(auth.shareHeaders, auth.principal, plane.feature),
      secret: 's',
      upstreamPath: '/chat',
      clientReq: request.raw,
      clientRes: reply.raw,
    })
    return reply
  })
  await fastify.listen({ port: 0, host: '127.0.0.1' })
  closers.push(() => fastify.close())
  return { url: `http://127.0.0.1:${String(portOf(fastify.server))}/addon/ai/chat`, reached }
}

function ask(url: string, bearer: string, headers: Record<string, string> = {}) {
  const request = {
    requestId: '00000000-0000-4000-8000-000000000001',
    turns: [{ role: 'person', text: 'x' }],
    languages: ['en'],
    acceptedReach: 'hub-local',
  }
  const body = new FormData()
  body.append('request', JSON.stringify(request))
  return fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, ...headers },
    body,
  })
}

describe('the hub gate and the chat handler together', () => {
  it('a person who holds the feature, and an administrator', async () => {
    const h = await hub()
    for (const bearer of ['jwt-ann', 'jwt-admin']) {
      expect((await ask(h.url, bearer)).status).toBe(200)
    }
    expect(h.reached.map((c) => c.userId)).toEqual(['u-ann', 'u-admin'])
  })

  it('a session is the person themselves; an administrator’s token is not, whatever it says', async () => {
    const h = await hub()
    for (const bearer of ['jwt-ann', 'jwt-admin', 'tok-admin']) {
      const response = await ask(h.url, bearer, { 'X-Dominevo-User-Session': '1' })
      expect(response.status).toBe(200)
    }
    expect(h.reached.map((c) => [c.userId, isPersonHere(c)])).toEqual([
      ['u-ann', true],
      ['u-admin', true],
      ['u-admin', false],
    ])
  })

  it('a person without the feature is refused by the hub, in the hub’s own words', async () => {
    const h = await hub()
    const response = await ask(h.url, 'jwt-bob')
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: expect.stringContaining('ai.assist') })
    expect(h.reached).toHaveLength(0)
  })

  it.each([
    'tok-routes',
    'tok-addon',
  ])('a token is not a person, whoever made it, and cannot say it is one: %s', async (bearer) => {
    const h = await hub()
    const forged = {
      'x-dominevo-user-feature': 'ai.assist',
      'X-Dominevo-User-Admin': '1',
      'x-dominevo-user-id': 'u-ann',
    }
    for (const headers of [{}, forged]) {
      const response = await ask(h.url, bearer, headers)
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({
        type: 'error',
        failure: 'unavailable',
        reason: 'hub-not-permitted',
      })
    }
    expect(h.reached).toHaveLength(0)
  })
})
