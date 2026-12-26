/**
 * D1133: the hub's `upgrade` branch for `/addon/<id>/<prefix>/...`. The
 * upstream is a REAL addon data-plane facility (secret check, prefix
 * multiplexing), the client a real `ws` socket, the verifier a fake that
 * knows one bearer.
 *
 * Disarm check (spec "a missing or invalid session"): remove the
 * `authorizeAddonBearer` call in `addon-ws-upgrade.ts` → the 401 rows go red.
 */
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http'
import { createAddonDataPlaneFacility, DataPlaneRegistry } from '@dominevo/server/system'
import {
  type AddonDataPlaneEndpoint,
  type DataPlaneDeviceGate,
  dataPlaneCallerOf,
  type IScopedLogger,
} from '@dominevo/types'
import WebSocket, { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { createRateLimiter } from '../../../auth/auth-rate-limit.js'
import type { CorsPolicy } from '../../cors/register-cors-policy.js'
import type { CredentialVerifier, Principal } from '../../../auth/credential-verifier.js'
import {
  createSocketTicketStore,
  type SocketTicketStore,
} from '../../../auth/socket-ticket-store.js'
import { createAddonWsUpgradeHandler } from '../addon-ws-upgrade.js'

const ADMIN: Principal = {
  subjectId: 'u-1',
  username: 'ro ot',
  scopes: ['*'],
  isAdmin: true,
  credentialId: 'c-1',
  auditTag: 'session',
  interactive: true,
  userDelegated: true,
}

function logger(): IScopedLogger & { warn: ReturnType<typeof vi.fn> } {
  const l = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

const verifier: CredentialVerifier = {
  verify: async (bearer) => (bearer === 'good' ? ADMIN : null),
  refusalOf: async () => null,
}

const policy = (deny: boolean): CorsPolicy => ({
  judge: () => (deny ? { kind: 'denied', origin: 'https://evil.example' } : { kind: 'no-origin' }),
  viewerOrigins: () => [],
})

const servers: Server[] = []
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((c) => c()))
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})

interface Rig {
  readonly port: number
  readonly seen: IncomingHttpHeaders[]
  readonly urls: string[]
  /** Resolves when the addon side of an upgraded socket closes. */
  readonly upstreamClosed: Promise<void>
  /** Closes the addon side from the server. */
  closeFromAddon(): void
  /** Stops the addon listener, leaving its endpoint registered. */
  stopAddon(): Promise<void>
  readonly trpcUpgrades: string[]
  readonly tickets: SocketTicketStore
  readonly warn: ReturnType<typeof vi.fn>
  clock: { now: number }
}

function portOf(s: Server): number {
  const addr = s.address()
  if (addr === null || typeof addr === 'string') throw new Error('not listening')
  return addr.port
}

/** A raw upgrade request: the path reaches the hub exactly as written. */
function rawUpgrade(port: number, path: string, cookie: string): Promise<number> {
  return new Promise((resolve) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      headers: { connection: 'Upgrade', upgrade: 'websocket', cookie },
    })
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', () => resolve(0))
    req.end()
  })
}

interface GateOptions {
  /** Serve the endpoint with `deviceGate: 'live-media'`. */
  readonly gated: boolean
  /** Hand the handler the live-media deps (a gated endpoint without them is refused). */
  readonly deps: boolean
  /** The gate the hub's registry holds for the endpoint, when not `live-media`. */
  readonly registered?: DataPlaneDeviceGate
}

const CAM = 31
const gateLookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === CAM ? 'camera' : null),
  getLocation: () => null,
}

async function rig(options: {
  websocket: boolean
  deny?: boolean
  gate?: GateOptions
}): Promise<Rig> {
  const seen: IncomingHttpHeaders[] = []
  const urls: string[] = []
  const addonSockets = new Set<WebSocket>()
  let markClosed: () => void = () => {}
  const upstreamClosed = new Promise<void>((r) => {
    markClosed = r
  })
  const wss = new WebSocketServer({ noServer: true })
  wss.on('connection', (ws) => {
    addonSockets.add(ws)
    ws.on('close', markClosed)
    ws.on('message', (data) => ws.send(`echo:${String(data)}`))
  })
  const endpoints: AddonDataPlaneEndpoint[] = []
  const facility = createAddonDataPlaneFacility({
    addonId: 'dash',
    logger: logger(),
    sink: { set: (_id, eps) => endpoints.splice(0, endpoints.length, ...eps) },
  })
  cleanups.push(() => facility.dispose())
  const base = {
    prefix: 'ui',
    access: 'authenticated' as const,
    ...(options.gate?.gated === true ? { deviceGate: 'live-media' as const } : {}),
    handler: (_req: unknown, res: { writeHead(n: number): { end(): void } }) => {
      res.writeHead(200).end()
    },
  }
  await facility.dataPlane.serve(
    options.websocket
      ? {
          ...base,
          websocket: true,
          upgrade: (req, socket, head) => {
            seen.push(req.headers)
            urls.push(req.url ?? '')
            wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
          },
        }
      : base,
  )
  const registry = new DataPlaneRegistry()
  const registered = options.gate?.registered
  registry.registerAddon(
    'dash',
    registered === undefined
      ? endpoints
      : endpoints.map((endpoint) => ({ ...endpoint, deviceGate: registered })),
  )
  const clock = { now: 1000 }
  const tickets = createSocketTicketStore(() => clock.now)
  const log = logger()
  const handle = createAddonWsUpgradeHandler({
    registry,
    verifier,
    corsPolicy: policy(options.deny === true),
    tickets,
    logger: log,
    ...(options.gate?.deps === true
      ? {
          liveMedia: {
            lookup: gateLookup,
            limiter: createRateLimiter({ windowMs: 60_000, max: 1000 }),
          },
        }
      : {}),
  })
  const trpcUpgrades: string[] = []
  const hub = createServer()
  hub.on('upgrade', (req, socket, head) => {
    if (handle(req, socket, head)) return
    trpcUpgrades.push(req.url ?? '')
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  })
  await new Promise<void>((r) => hub.listen(0, '127.0.0.1', () => r()))
  servers.push(hub)
  return {
    port: portOf(hub),
    seen,
    urls,
    upstreamClosed,
    closeFromAddon: () => addonSockets.forEach((w) => w.close()),
    stopAddon: () => facility.dispose().then(() => undefined),
    trpcUpgrades,
    tickets,
    warn: log.warn,
    clock,
  }
}

function connect(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; ws: WebSocket | null }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers })
    ws.once('open', () => resolve({ status: 101, ws }))
    ws.once('unexpected-response', (_req, res) => {
      res.resume()
      resolve({ status: res.statusCode ?? 0, ws: null })
    })
    ws.once('error', () => resolve({ status: 0, ws: null }))
  })
}

function opened(ws: WebSocket | null): WebSocket {
  if (ws === null) throw new Error('expected an open socket')
  return ws
}

const echo = (ws: WebSocket): Promise<string> =>
  new Promise((resolve) => {
    ws.once('message', (d) => resolve(String(d)))
    ws.send('hi')
  })

describe('addon websocket upgrade — a deviceGate plane (planning#1282)', () => {
  const headers = { cookie: 'dominevo_session=good' }

  it('upgrades a known camera for a caller the WebRTC check admits', async () => {
    const r = await rig({ websocket: true, gate: { gated: true, deps: true } })
    const { status, ws } = await connect(r.port, `/addon/dash/ui/${String(CAM)}/audio`, headers)
    expect(status).toBe(101)
    ws?.close()
    expect(r.seen).toHaveLength(1)
  })

  it('answers 404 for an unknown camera and never reaches the addon', async () => {
    const r = await rig({ websocket: true, gate: { gated: true, deps: true } })
    const { status } = await connect(r.port, '/addon/dash/ui/999/audio', headers)
    expect(status).toBe(404)
    expect(r.seen).toHaveLength(0)
    expect(r.warn).toHaveBeenCalledWith(
      'live media: refused',
      expect.objectContaining({ tags: { deviceId: 999 } }),
    )
  })

  it('answers 404 for a path that names no camera', async () => {
    const r = await rig({ websocket: true, gate: { gated: true, deps: true } })
    const { status } = await connect(r.port, '/addon/dash/ui/audio', headers)
    expect(status).toBe(404)
    expect(r.seen).toHaveLength(0)
  })

  it('fails closed when the handler was built without the gate deps', async () => {
    const r = await rig({ websocket: true, gate: { gated: true, deps: false } })
    const { status } = await connect(r.port, `/addon/dash/ui/${String(CAM)}/audio`, headers)
    expect(status).toBe(404)
    expect(r.seen).toHaveLength(0)
  })

  it('a recorded-media gate answers 403 to an address that names no camera (D1274)', async () => {
    const r = await rig({
      websocket: true,
      gate: { gated: true, deps: true, registered: 'recording' },
    })
    const { status } = await connect(r.port, '/addon/dash/ui/audio', headers)
    expect(status).toBe(403)
    expect(r.seen).toHaveLength(0)
  })

  it('a gate judged on the answer never opens a socket, which has none (D1274)', async () => {
    const r = await rig({
      websocket: true,
      gate: { gated: true, deps: true, registered: 'event-media' },
    })
    const { status } = await connect(r.port, `/addon/dash/ui/${String(CAM)}/audio`, headers)
    expect(status).toBe(404)
    expect(r.seen).toHaveLength(0)
  })

  it('an ungated plane is not asked about the camera', async () => {
    const r = await rig({ websocket: true, gate: { gated: false, deps: true } })
    const { status, ws } = await connect(r.port, '/addon/dash/ui/999/audio', headers)
    expect(status).toBe(101)
    ws?.close()
  })
})

describe('addon websocket upgrade (D1133)', () => {
  it('an authenticated upgrade reaches the addon handler and echoes frames', async () => {
    const r = await rig({ websocket: true })
    const { status, ws } = await connect(r.port, '/addon/dash/ui/socket?x=1', {
      cookie: 'dominevo_session=good',
    })
    expect(status).toBe(101)
    expect(await echo(opened(ws))).toBe('echo:hi')
    ws?.close()
    expect(r.seen).toHaveLength(1)
  })

  it('a bearer in the Authorization header authenticates too', async () => {
    const r = await rig({ websocket: true })
    const { status, ws } = await connect(r.port, '/addon/dash/ui/socket', {
      authorization: 'Bearer good',
    })
    expect(status).toBe(101)
    ws?.close()
  })

  it.each([
    ['no credential', {}],
    ['an invalid session', { cookie: 'dominevo_session=bad' }],
  ])('%s gets 401 and the upstream never sees the request', async (_n, headers) => {
    const r = await rig({ websocket: true })
    const { status } = await connect(r.port, '/addon/dash/ui/socket', headers)
    expect(status).toBe(401)
    expect(r.seen).toHaveLength(0)
  })

  it('a foreign Origin is refused (D707) before anything else', async () => {
    const r = await rig({ websocket: true, deny: true })
    const { status } = await connect(r.port, '/addon/dash/ui/socket', {
      cookie: 'dominevo_session=good',
      origin: 'https://evil.example',
    })
    expect(status).toBe(403)
    expect(r.seen).toHaveLength(0)
  })

  it('client x-dominevo-* headers never reach the upstream; the secret and caller do', async () => {
    const r = await rig({ websocket: true })
    const { ws } = await connect(r.port, '/addon/dash/ui/socket', {
      cookie: 'dominevo_session=good',
      'x-dominevo-user': 'forged',
      'x-dominevo-user-id': 'someone-else',
      'x-dominevo-user-admin': '0',
      'x-dominevo-share-kind': 'grid-view',
      'x-dominevo-dataplane-secret': 'guess',
      'x-dominevo-foo': 'client-only',
    })
    ws?.close()
    expect(r.seen[0]?.['x-dominevo-user']).toBe(encodeURIComponent('ro ot'))
    // The verified user id and admin flag are the hub's word, never the client's (D1170).
    expect(r.seen[0]?.['x-dominevo-user-id']).toBe(ADMIN.subjectId)
    expect(r.seen[0]?.['x-dominevo-user-admin']).toBe('1')
    expect(r.seen[0]?.['x-dominevo-share-kind']).toBeUndefined()
    // A header only the client names is not the hub's to overwrite: it must be dropped.
    expect(r.seen[0]?.['x-dominevo-foo']).toBeUndefined()
    // The facility only admits the REAL secret: reaching the handler proves it was injected.
    expect(r.seen).toHaveLength(1)
  })

  it('an endpoint without websocket: true gets no upgrade (404); /trpc still upgrades', async () => {
    const r = await rig({ websocket: false })
    const { status } = await connect(r.port, '/addon/dash/ui/socket', {
      cookie: 'dominevo_session=good',
    })
    expect(status).toBe(404)
    const trpc = await connect(r.port, '/trpc')
    expect(trpc.status).toBe(101)
    trpc.ws?.close()
    expect(r.trpcUpgrades).toEqual(['/trpc'])
  })

  it('an unknown addon is 404', async () => {
    const r = await rig({ websocket: true })
    const { status } = await connect(r.port, '/addon/nope/ui/socket', {
      cookie: 'dominevo_session=good',
    })
    expect(status).toBe(404)
  })
  it('an encoded dot-segment is refused with 400 before anything is matched', async () => {
    const r = await rig({ websocket: true })
    expect(await rawUpgrade(r.port, '/addon/dash/ui/%2e%2e/secret', 'dominevo_session=good')).toBe(
      400,
    )
    expect(r.seen).toHaveLength(0)
  })

  it('a prefix collision (uiX vs ui) is not routed', async () => {
    const r = await rig({ websocket: true })
    expect(await rawUpgrade(r.port, '/addon/dash/uiX/socket', 'dominevo_session=good')).toBe(404)
    expect(r.seen).toHaveLength(0)
  })

  it('the query string reaches the upstream', async () => {
    const r = await rig({ websocket: true })
    const { ws } = await connect(r.port, '/addon/dash/ui/socket?a=1&b=two', {
      cookie: 'dominevo_session=good',
    })
    ws?.close()
    expect(r.urls).toEqual(['/socket?a=1&b=two'])
  })

  it('an upstream that is down answers 502', async () => {
    const r = await rig({ websocket: true })
    await r.stopAddon()
    expect(await rawUpgrade(r.port, '/addon/dash/ui/socket', 'dominevo_session=good')).toBe(502)
  })

  it('closing the client closes the upstream socket', async () => {
    const r = await rig({ websocket: true })
    const { ws } = await connect(r.port, '/addon/dash/ui/socket', {
      cookie: 'dominevo_session=good',
    })
    await echo(opened(ws))
    ws?.terminate()
    await r.upstreamClosed
  })

  it('closing the upstream closes the client socket', async () => {
    const r = await rig({ websocket: true })
    const { ws } = await connect(r.port, '/addon/dash/ui/socket', {
      cookie: 'dominevo_session=good',
    })
    const client = opened(ws)
    await echo(client)
    const closed = new Promise<void>((resolve) => client.once('close', () => resolve()))
    r.closeFromAddon()
    await closed
  })
})

describe('addon websocket upgrade with a socket ticket (planning#1247)', () => {
  const route = { addonId: 'dash', prefix: 'ui' }

  it('a minted ticket opens the socket once, with its principal, and is stripped before the addon', async () => {
    const r = await rig({ websocket: true })
    const { ticket } = r.tickets.mint(ADMIN, route)
    const first = await connect(r.port, `/addon/dash/ui/socket?x=1&ticket=${ticket}`)
    expect(first.status).toBe(101)
    expect(await echo(opened(first.ws))).toBe('echo:hi')
    first.ws?.close()
    expect(r.urls).toEqual(['/socket?x=1'])
    expect(r.seen[0]?.['x-dominevo-user-id']).toBe('u-1')
    const second = await connect(r.port, `/addon/dash/ui/socket?ticket=${ticket}`)
    expect(second.status).toBe(401)
    expect(JSON.stringify(r.warn.mock.calls)).not.toContain(ticket)
  })

  it('carries the device binding of the caller, never a forged one, as the HTTP path does', async () => {
    const r = await rig({ websocket: true })
    const forged = { 'x-dominevo-device-binding': '99' }
    for (const principal of [{ ...ADMIN, deviceBinding: CAM }, ADMIN]) {
      const { ticket } = r.tickets.mint(principal, route)
      const { ws } = await connect(r.port, `/addon/dash/ui/socket?ticket=${ticket}`, forged)
      ws?.close()
    }
    expect(r.seen.map((headers) => dataPlaneCallerOf({ headers }))).toMatchObject([
      { kind: 'person', userId: 'u-1', deviceBinding: CAM },
      { kind: 'person', userId: 'u-1', deviceBinding: null },
    ])
  })

  it('splices out only the ticket pair and leaves the rest of the query byte-exact', async () => {
    const r = await rig({ websocket: true })
    const { ticket } = r.tickets.mint(ADMIN, route)
    const first = await connect(r.port, `/addon/dash/ui/s?a=%20b&ticket=${ticket}&c=d%2Be`)
    expect(first.status).toBe(101)
    first.ws?.close()
    expect(r.urls).toEqual(['/s?a=%20b&c=d%2Be'])
  })

  it('refuses an expired ticket', async () => {
    const r = await rig({ websocket: true })
    const { ticket } = r.tickets.mint(ADMIN, route)
    r.clock.now += 60_000
    expect((await connect(r.port, `/addon/dash/ui/?ticket=${ticket}`)).status).toBe(401)
  })

  it('refuses a ticket minted for another addon or prefix', async () => {
    const r = await rig({ websocket: true })
    const other = r.tickets.mint(ADMIN, {
      addonId: 'dash',
      prefix: 'elsewhere',
    }).ticket
    expect((await connect(r.port, `/addon/dash/ui/?ticket=${other}`)).status).toBe(401)
    const foreign = r.tickets.mint(ADMIN, {
      addonId: 'net-tools',
      prefix: 'ui',
    }).ticket
    expect((await connect(r.port, `/addon/dash/ui/?ticket=${foreign}`)).status).toBe(401)
  })

  it('refuses an unknown ticket and names the reason without the value', async () => {
    const r = await rig({ websocket: true })
    expect((await connect(r.port, '/addon/dash/ui/?ticket=nope-nope')).status).toBe(401)
    const text = JSON.stringify(r.warn.mock.calls)
    expect(text).toContain('socket ticket refused: unknown')
    expect(text).not.toContain('nope-nope')
  })
})
