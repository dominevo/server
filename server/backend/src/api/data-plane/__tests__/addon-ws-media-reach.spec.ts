/**
 * The way in to a socket that serves many cameras (planning#1368): a TLS listener and a plain one in
 * front of the real upgrade handler, the real addon facility behind it, real tickets and origins.
 *
 * Disarm: the TLS check below the ticket -> "is refused on a plain address"; `upgradeBearerOf`
 * reading the cookie for every origin -> the origin rows; the proxy keeping a client's reach header ->
 * "a forged reach".
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createAddonDataPlaneFacility,
  DataPlaneRegistry,
  type DeviceScopeLookup,
  ensureTlsCert,
} from '@dominevo/server/system'
import { MEDIA_REACH_HEADER, type UserScope } from '@dominevo/types'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket, { WebSocketServer } from 'ws'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { credentialKeyOf } from '../../../auth/credential-key.js'
import type { Principal } from '../../../auth/credential-verifier.js'
import { OpenMediaConnections } from '../../../auth/open-media-connections.js'
import { createPrincipalNow } from '../../../auth/principal-now.js'
import { SessionConnections } from '../../../auth/session-connections.js'
import { createSocketTicketStore } from '../../../auth/socket-ticket-store.js'
import { createCorsPolicy } from '../../cors/register-cors-policy.js'
import { createAddonWsUpgradeHandler } from '../addon-ws-upgrade.js'

const A = 31
const B = 32
const HOSTED = 'https://viewer.example'
const PATH = '/addon/cams/many'
const COOKIE = { cookie: 'dominevo_session=good' }
const HEADER = { authorization: 'Bearer good' }

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}
const grants = (...ids: readonly number[]): readonly UserScope[] => [
  { type: 'grants', items: ids.map((deviceId) => ({ kind: 'device', deviceId })) },
]
const ANN: Principal = {
  subjectId: 'ann',
  username: 'ann',
  scopes: grants(A),
  isAdmin: false,
  credentialId: 's-1',
  auditTag: 'session',
  interactive: true,
  userDelegated: true,
  sessionId: 's-1',
}

let cert: { cert: string; key: string }
let dir = ''
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'media-reach-tls-'))
  await ensureTlsCert(dir)
  const read = (name: string): string => readFileSync(join(dir, 'tls', name), 'utf8')
  cert = { cert: read('dominevo.crt'), key: read('dominevo.key') }
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const cleanups: Array<() => Promise<unknown>> = []
beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  removePolicy()
  await Promise.all(cleanups.splice(0).map((c) => c()))
})

async function listen(server: Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('not listening')
  return address.port
}

interface RigOptions {
  /** `false`: the hub computes no reach. */
  readonly wired?: boolean
  readonly listed?: readonly string[]
  /** `false`: a plane that declares no reach. */
  readonly manyCameras?: boolean
  /** The plane answers this instead of the handshake. */
  readonly refuses?: string
}

async function rig({
  wired = true,
  listed = [HOSTED],
  manyCameras = true,
  refuses,
}: RigOptions = {}) {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const logger = { ...log, child: () => logger, withTags: () => logger }
  const seen: IncomingHttpHeaders[] = []
  const urls: string[] = []
  const wss = new WebSocketServer({ noServer: true })
  const byId = new Map<string, WebSocket>()
  const registry = new DataPlaneRegistry()
  const facility = createAddonDataPlaneFacility({
    addonId: 'cams',
    logger,
    sink: { set: (id, endpoints) => registry.registerAddon(id, endpoints) },
  })
  cleanups.push(() => facility.dispose())
  await facility.dataPlane.serve({
    prefix: 'many',
    access: 'viewer',
    handler: (_req, res) => void res.writeHead(404).end(),
    websocket: true,
    upgrade: (req, socket, head) => {
      seen.push(req.headers)
      urls.push(req.url ?? '')
      if (refuses !== undefined) {
        socket.end(`HTTP/1.1 ${refuses}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        byId.set(String(req.headers['x-dominevo-connection-id']), ws)
      })
    },
    ...(manyCameras
      ? {
          mediaReach: {
            end: (id: string, reason: string) => {
              byId.get(id)?.close(4001, reason)
              return byId.has(id)
            },
          },
        }
      : {}),
  })
  const world = { scopes: grants(A), sockets: true }
  const sessions = new SessionConnections()
  const connections = new OpenMediaConnections({
    principalsNow: createPrincipalNow({
      users: () => ({
        listUsers: async () => [
          { id: 'ann', username: 'ann', isAdmin: false, scopes: world.scopes },
        ],
      }),
      tokenRows: () => null,
      sessionRefusal: () => null,
      lookup,
    }),
    fleet: () => [{ id: A }, { id: B }],
    lookup,
    sessions,
    logger,
  })
  const tickets = createSocketTicketStore()
  const verify = vi.fn(async (bearer: string | null | undefined) =>
    bearer === 'good' ? ANN : null,
  )
  const handle = createAddonWsUpgradeHandler({
    registry,
    verifier: { verify, refusalOf: async () => null },
    corsPolicy: createCorsPolicy({ configuredOrigins: () => listed, logger }),
    tickets,
    logger,
    ...(wired ? { mediaConnections: connections } : {}),
  })
  const secure = createTlsServer(cert)
  const plain = createServer()
  for (const server of [secure, plain]) {
    server.on('upgrade', (req, socket, head) => void handle(req, socket, head))
  }
  const ports = { wss: await listen(secure), ws: await listen(plain) }
  const connect = (
    headers: Record<string, string>,
    { scheme = 'wss', query = '' }: { scheme?: 'wss' | 'ws'; query?: string } = {},
  ) =>
    new Promise<{ status: number; body: string; ws: WebSocket | null }>((resolve) => {
      const ws = new WebSocket(`${scheme}://127.0.0.1:${ports[scheme]}${PATH}${query}`, {
        headers,
        rejectUnauthorized: false,
      })
      ws.once('open', () => {
        cleanups.unshift(async () => ws.terminate())
        resolve({ status: 101, body: '', ws })
      })
      ws.once('unexpected-response', (_req, res) => {
        res.setEncoding('utf8')
        let body = ''
        res.on('data', (part: string) => (body += part))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, ws: null }))
      })
      ws.once('error', () => resolve({ status: 0, body: '', ws: null }))
    })
  const ticket = () => tickets.mint(ANN, { addonId: 'cams', prefix: 'many' }).ticket
  return { connect, connections, sessions, ticket, seen, urls, world, verify, ports, log }
}

type Way = 'cookie' | 'header' | 'ticket'
const own = 'https://hub.example'

describe('the way in to a socket that serves many cameras', () => {
  it.each<readonly [string, string | null, Way, number]>([
    ['a page on the hub, with its cookie', own, 'cookie', 101],
    ['a page on the hub, with a ticket', own, 'ticket', 101],
    ['a page of another listed origin, with a ticket', HOSTED, 'ticket', 101],
    ['a page of another listed origin, with a cookie', HOSTED, 'cookie', 401],
    ['a page of another listed origin, with a header', HOSTED, 'header', 401],
    ['a page from a file, with a ticket', 'null', 'ticket', 101],
    ['a page from a file, with a cookie', 'null', 'cookie', 401],
    ['a page from a file, with a header', 'null', 'header', 401],
    ['a client that is no browser, with a header', null, 'header', 101],
    ['a client that is no browser, with a cookie', null, 'cookie', 401],
    ['a page of an unknown origin, with a cookie', 'https://other.example', 'cookie', 403],
    ['a page of an unknown origin, with a ticket', 'https://other.example', 'ticket', 403],
  ])('%s', async (_name, origin, way, status) => {
    const r = await rig()
    const headers = {
      host: 'hub.example',
      ...(origin === null ? {} : { origin }),
      ...(way === 'cookie' ? COOKIE : way === 'header' ? HEADER : {}),
    }
    const answer = await r.connect(
      headers,
      way === 'ticket' ? { query: `?ticket=${r.ticket()}` } : {},
    )
    expect(answer.status).toBe(status)
    expect(r.seen).toHaveLength(status === 101 ? 1 : 0)
    if (status === 403) expect(r.verify).not.toHaveBeenCalled()
  })

  it('the hub stays its own page when its address is also in the list of other origins', async () => {
    const r = await rig({ listed: [HOSTED, own] })
    expect((await r.connect({ host: 'hub.example', origin: own, ...COOKIE })).status).toBe(101)
  })

  it.each([
    '429 Too Many Requests',
    '404 Not Found',
  ])('a connection the plane answers with %s is not followed', async (refuses) => {
    const r = await rig({ refuses })
    expect((await r.connect(HEADER)).status).toBe(Number(refuses.slice(0, 3)))
    expect(r.connections.size).toBe(0)
  })

  it.each<readonly [string, string | null, Way, number]>([
    ['a page from a file, with a ticket', 'null', 'ticket', 101],
    ['a page from a file, with a cookie', 'null', 'cookie', 401],
    ['a page from a file, with a header', 'null', 'header', 401],
    ['a page of another listed origin, with a cookie', HOSTED, 'cookie', 101],
    ['a client that is no browser, with a cookie', null, 'cookie', 101],
  ])('a plane that declares no reach: %s', async (_name, origin, way, status) => {
    const r = await rig({ manyCameras: false })
    const headers = {
      ...(origin === null ? {} : { origin }),
      ...(way === 'cookie' ? COOKIE : way === 'header' ? HEADER : {}),
    }
    const query = way === 'ticket' ? `?ticket=${r.ticket()}` : ''
    expect((await r.connect(headers, { query })).status).toBe(status)
    expect(r.seen).toHaveLength(status === 101 ? 1 : 0)
    expect(r.connections.size).toBe(0)
  })

  it('spends a ticket once, and a bad ticket is not covered by a cookie', async () => {
    const r = await rig()
    const query = `?ticket=${r.ticket()}`
    const headers = { host: 'hub.example', origin: own, ...COOKIE }
    expect((await r.connect(headers, { query })).status).toBe(101)
    expect((await r.connect(headers, { query })).status).toBe(401)
    expect(r.seen).toHaveLength(1)
    // The addon and the log never see it.
    expect(r.urls).toEqual(['/'])
    expect(JSON.stringify(Object.values(r.log).flatMap((f) => f.mock.calls))).not.toContain(
      query.slice(8),
    )
  })

  it('is refused on a plain address before the ticket is read', async () => {
    const r = await rig()
    const query = `?ticket=${r.ticket()}`
    const refused = await r.connect({ origin: 'null' }, { scheme: 'ws', query })
    expect(refused).toMatchObject({ status: 426, body: '{"reason":"insecure-address"}' })
    expect((await r.connect({ origin: 'null' }, { query })).status).toBe(101)
  })

  it('writes the reach itself: a forged reach and a forged id are dropped', async () => {
    const r = await rig()
    await r.connect({
      ...HEADER,
      [MEDIA_REACH_HEADER]: 'live=31-32;recordings=31-32;clips=31-32;talk=31-32',
      'X-Dominevo-Media-Values': 'events=31-32',
      'X-Dominevo-Connection-Id': 'mine',
      'X-Dominevo-Connection-End': 'signed-out',
      'X-Dominevo-Connection-Place': 'live-view',
      'X-Dominevo-User-Credential': 'mine',
    })
    expect(r.seen[0]?.[MEDIA_REACH_HEADER]).toBe('live=31;recordings=31;clips=31;talk=31')
    // The values too (D1354): what a client writes there is never what the plane reads.
    expect(r.seen[0]?.['x-dominevo-media-values']).toBe('events=31')
    expect(r.seen[0]?.['x-dominevo-connection-id']).not.toBe('mine')
    expect(r.seen[0]?.['x-dominevo-connection-end']).toBeUndefined()
    expect(r.seen[0]?.['x-dominevo-connection-place']).toBe('app')
    expect(r.seen[0]?.['x-dominevo-user-id']).toBe('ann')
    expect(r.seen[0]?.['x-dominevo-user-credential']).toBe(credentialKeyOf(ANN))
  })

  it('a socket opened with a ticket has the key of the login that asked for the ticket', async () => {
    const r = await rig()
    await r.connect({ origin: 'null' }, { query: `?ticket=${r.ticket()}` })
    expect(r.seen[0]?.['x-dominevo-user-credential']).toBe(credentialKeyOf(ANN))
  })

  it('is refused when the hub computes no reach', async () => {
    const r = await rig({ wired: false })
    expect((await r.connect(HEADER)).status).toBe(503)
    expect(r.seen).toHaveLength(0)
  })

  it('closes with the reason when a camera is taken away, and connects again with what is left', async () => {
    const r = await rig()
    r.world.scopes = grants(A, B)
    const { ws } = await r.connect(HEADER)
    const closed = new Promise((resolve) => {
      ws?.once('close', (code, reason) => resolve([code, String(reason)]))
    })
    expect(await r.connections.review()).toBe(0)
    r.world.scopes = grants(A)
    expect(await r.connections.review()).toBe(1)
    expect(await closed).toEqual([4001, 'access-changed'])
    await r.connect(HEADER)
    expect(r.seen.map((h) => h[MEDIA_REACH_HEADER])).toEqual([
      'live=31-32;recordings=31-32;clips=31-32;talk=31-32',
      'live=31;recordings=31;clips=31;talk=31',
    ])
  })
})
