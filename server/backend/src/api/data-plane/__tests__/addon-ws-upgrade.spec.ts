/**
 * D1133: the hub's `upgrade` branch for `/addon/<id>/<prefix>/...`. The
 * upstream is a REAL addon data-plane facility (secret check, prefix
 * multiplexing), the client a real `ws` socket, the verifier a fake that
 * knows one bearer.
 *
 * Disarm check (spec "a missing or invalid session"): remove the
 * `authorizeAddonBearer` call in `addon-ws-upgrade.ts` → the 401 rows go red.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createAddonDataPlaneFacility, DataPlaneRegistry } from '@dominevo/server/system'
import type { AddonDataPlaneEndpoint, IScopedLogger } from '@dominevo/types'
import WebSocket, { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CorsPolicy } from '../../cors/register-cors-policy.js'
import type { CredentialVerifier, Principal } from '../../../auth/credential-verifier.js'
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
  readonly trpcUpgrades: string[]
}

async function rig(options: { websocket: boolean; deny?: boolean }): Promise<Rig> {
  const seen: IncomingHttpHeaders[] = []
  const wss = new WebSocketServer({ noServer: true })
  wss.on('connection', (ws) => ws.on('message', (data) => ws.send(`echo:${String(data)}`)))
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
            wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
          },
        }
      : base,
  )
  const registry = new DataPlaneRegistry()
  registry.registerAddon('dash', endpoints)
  const handle = createAddonWsUpgradeHandler({
    registry,
    verifier,
    corsPolicy: policy(options.deny === true),
    logger: logger(),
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
  const addr = hub.address() as AddressInfo
  return { port: addr.port, seen, trpcUpgrades }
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

const echo = (ws: WebSocket): Promise<string> =>
  new Promise((resolve) => {
    ws.once('message', (d) => resolve(String(d)))
    ws.send('hi')
  })

describe('addon websocket upgrade (D1133)', () => {
  it('an authenticated upgrade reaches the addon handler and echoes frames', async () => {
    const r = await rig({ websocket: true })
    const { status, ws } = await connect(r.port, '/addon/dash/ui/socket?x=1', {
      cookie: 'dominevo_session=good',
    })
    expect(status).toBe(101)
    expect(await echo(ws as WebSocket)).toBe('echo:hi')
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
      'x-dominevo-share-kind': 'grid-view',
      'x-dominevo-dataplane-secret': 'guess',
    })
    ws?.close()
    expect(r.seen[0]?.['x-dominevo-user']).toBe(encodeURIComponent('ro ot'))
    expect(r.seen[0]?.['x-dominevo-share-kind']).toBeUndefined()
    // the facility only admits the REAL secret: reaching the handler proves it was injected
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
})
