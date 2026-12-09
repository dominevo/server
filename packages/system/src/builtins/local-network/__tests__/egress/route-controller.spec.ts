import * as fs from 'node:fs/promises'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RouteController, type ControllerDeps } from '../../egress/route-controller.js'
import type { StoredRoute } from '../../egress/route-store.js'
import { directUpstream, type FrontUpstream } from '../../egress/upstreams.js'

const FAKE = fileURLToPath(new URL('./fake-wireproxy.mjs', import.meta.url))
const KEY = `${'A'.repeat(43)}=`
const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

function vpnRoute(overrides: Partial<StoredRoute> = {}): StoredRoute {
  return {
    route: {
      id: 'r1',
      name: 'vpn one',
      nodeId: 'hub',
      createdAt: 1,
      updatedAt: 1,
      kind: 'vpn-wireguard',
      config: {
        address: '10.5.0.2/32',
        publicKey: KEY,
        endpoint: '198.51.100.7:51820',
        dns: '1.1.1.1',
        mtu: 1280,
      },
    },
    rev: 1,
    privateKey: KEY,
    password: null,
    lock: null,
    secretsSet: { privateKey: true, password: false },
    externalKey: null,
    ...overrides,
  }
}

interface Ips {
  exit: string | null
  direct: string | null
}

let tmpRoot: string
let report: string
let controller: RouteController | undefined
let echoServer: net.Server | undefined
let ips: Ips

function deps(over: Partial<ControllerDeps> = {}): ControllerDeps {
  return {
    logger,
    tmpRoot,
    epoch: 7,
    executable: async () => ({
      binaryPath: process.execPath,
      binaryArgs: [FAKE],
    }),
    lookup: async (up: FrontUpstream) => (up === directUpstream ? ips.direct : ips.exit),
    supervisor: {
      env: { FAKE_REPORT: report },
      readyConfirmMs: 10,
      healthIntervalMs: 60_000,
      startupTimeoutMs: 5_000,
      maxRestarts: 1,
      backoffBaseMs: 10,
      backoffCapMs: 20,
    },
    checkIntervalMs: 60_000,
    ...over,
  }
}

async function until(cond: () => boolean, ms = 4_000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 15))
  }
}

async function startEcho(): Promise<number> {
  const server = net.createServer((s) => s.pipe(s))
  echoServer = server
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const addr = server.address()
  if (addr === null || typeof addr === 'string') throw new Error('no address')
  return addr.port
}

/** One SOCKS5 CONNECT to 127.0.0.1:port through the front; returns the reply code and the socket. */
async function socksConnect(
  frontPort: number,
  port: number,
): Promise<{ code: number; socket: net.Socket }> {
  const socket = net.connect({ host: '127.0.0.1', port: frontPort })
  const chunks: Buffer[] = []
  socket.on('data', (c) => chunks.push(c))
  socket.on('error', () => undefined)
  await new Promise<void>((r) => socket.once('connect', () => r()))
  const portBytes = Buffer.alloc(2)
  portBytes.writeUInt16BE(port)
  socket.write(Buffer.from([5, 1, 0]))
  await until(() => Buffer.concat(chunks).length >= 2)
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 1, 127, 0, 0, 1]), portBytes]))
  await until(() => Buffer.concat(chunks).length >= 12)
  const code = Buffer.concat(chunks)[3] ?? 255
  chunks.length = 0
  return { code, socket }
}

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'egress-spec-'))
  report = path.join(tmpRoot, 'report.json')
  tmpRoot = path.join(tmpRoot, 'cfg')
  ips = { exit: '203.0.113.9', direct: '198.51.100.1' }
})

afterEach(async () => {
  await controller?.stop()
  controller = undefined
  await new Promise<void>((r) => (echoServer === undefined ? r() : echoServer.close(() => r())))
  echoServer = undefined
})

describe('RouteController fail-closed front (VPN)', () => {
  it('refuses every connection until the exit is proven different from the direct address', async () => {
    ips.exit = null // the echo services cannot be reached through the tunnel yet
    const echoPort = await startEcho()
    controller = new RouteController(vpnRoute(), deps())
    await controller.start()
    await until(() => controller?.getRuntime().lastCheckedAt !== null)

    const runtime = controller.getRuntime()
    expect(runtime.state).toBe('ready')
    expect(runtime.verdict).toBe('unknown')
    expect(runtime.exitIp).toBeNull() // a failed lookup is null, never a stale value
    const frontPort = runtime.frontPort ?? 0

    const refused = await socksConnect(frontPort, echoPort)
    expect(refused.code).toBe(2)
    expect(controller.acquire('test', 'addon-x')).toMatchObject({
      ok: false,
      reason: 'not-ready',
    })

    ips.exit = '203.0.113.9'
    await controller.checkNow()
    expect(controller.getRuntime().verdict).toBe('ok')
    const allowed = await socksConnect(frontPort, echoPort)
    expect(allowed.code).toBe(0)
    allowed.socket.write('ping')
    const echoed = await new Promise<string>((r) =>
      allowed.socket.once('data', (d) => r(d.toString())),
    )
    expect(echoed).toBe('ping')
    allowed.socket.destroy()

    const got = controller.acquire('test', 'addon-x')
    expect(got).toMatchObject({ ok: true, routeId: 'r1', epoch: 7 })
    expect(got.ok && got.socks5Url).toBe(`socks5h://127.0.0.1:${frontPort}`)
    expect(controller.usedBy()).toEqual([
      { addonId: 'addon-x', purpose: 'test', at: expect.any(Number) },
    ])
  })

  it('a leak refuses new connections and cuts the open ones', async () => {
    const echoPort = await startEcho()
    controller = new RouteController(vpnRoute(), deps())
    await controller.start()
    await until(() => controller?.getRuntime().verdict === 'ok')
    const frontPort = controller.getRuntime().frontPort ?? 0
    const open = await socksConnect(frontPort, echoPort)
    expect(open.code).toBe(0)
    const closed = new Promise<void>((r) => open.socket.once('close', () => r()))

    ips.exit = ips.direct // the exit is now the node's own address
    await controller.checkNow()

    await closed
    expect(controller.getRuntime().verdict).toBe('leak')
    expect((await socksConnect(frontPort, echoPort)).code).toBe(2)
    expect(controller.acquire('t', 'a')).toMatchObject({
      ok: false,
      reason: 'leak',
    })
  })

  it('an unknown check never changes the state or the verdict', async () => {
    controller = new RouteController(vpnRoute(), deps())
    await controller.start()
    await until(() => controller?.getRuntime().verdict === 'ok')
    ips.exit = null
    ips.direct = null
    await controller.checkNow()
    const runtime = controller.getRuntime()
    expect(runtime.state).toBe('ready')
    expect(runtime.verdict).toBe('ok')
    expect(runtime.exitIp).toBeNull()
    expect(runtime.directIp).toBeNull()
  })

  it('logs WHY a check gave no address, tagged with the route id', async () => {
    const lines: { msg: string; meta: unknown }[] = []
    const logged = {
      ...logger,
      warn: (msg: string, extras?: { meta?: unknown }) => lines.push({ msg, meta: extras?.meta }),
    }
    controller = new RouteController(
      vpnRoute(),
      deps({
        logger: logged,
        lookup: async (up: FrontUpstream, _urls, report) => {
          if (up === directUpstream) return '203.0.113.5'
          report('https://a.example: connection refused')
          return null
        },
      }),
    )
    await controller.start()
    await until(() => controller?.getRuntime().lastCheckedAt !== null)
    const line = lines.find((l) => l.msg.includes('leak check: no exit address'))
    expect(line?.msg).toContain('https://a.example: connection refused')
    expect(line?.meta).toEqual({ routeId: 'r1' })
  })

  it('deletes the 0600 config once the route is healthy', async () => {
    controller = new RouteController(vpnRoute(), deps())
    await controller.start()
    await until(() => controller?.getRuntime().state === 'ready')
    const seen = JSON.parse(await fs.readFile(report, 'utf8')) as {
      mode: string
      hasKey: boolean
    }
    expect(seen).toMatchObject({ mode: '600', hasKey: true })
    expect(await fs.readdir(tmpRoot)).toEqual([])
  })

  it('fails by name, and refuses, when the platform has no pinned binary', async () => {
    controller = new RouteController(
      vpnRoute(),
      deps({
        executable: async () => {
          throw new Error('VPN routes are not supported on darwin/arm64 yet')
        },
      }),
    )
    await controller.start()
    const runtime = controller.getRuntime()
    expect(runtime.state).toBe('failed')
    expect(runtime.reason).toContain('darwin/arm64')
    expect(controller.acquire('t', 'a')).toMatchObject({
      ok: false,
      reason: 'failed',
    })
  })

  it('fails when the stored private key is unavailable', async () => {
    controller = new RouteController(
      vpnRoute({ privateKey: null, lock: 'keychain locked' }),
      deps(),
    )
    await controller.start()
    expect(controller.getRuntime().state).toBe('failed')
    expect(controller.getRuntime().reason).toContain('keychain')
  })
})

describe('RouteController across a tunnel bounce and a restart', () => {
  it('refuses a bounced tunnel until a check proves the NEW instance', async () => {
    const echoPort = await startEcho()
    let gate: Promise<void> | null = null
    let release: () => void = () => undefined
    controller = new RouteController(
      vpnRoute(),
      deps({
        lookup: async (up: FrontUpstream) => {
          if (gate !== null) await gate
          return up === directUpstream ? ips.direct : ips.exit
        },
        supervisor: {
          env: { FAKE_REPORT: report, FAKE_EXIT_AFTER_MS: '700' },
          readyConfirmMs: 10,
          healthIntervalMs: 60_000,
          startupTimeoutMs: 5_000,
          maxRestarts: 1,
          backoffBaseMs: 10,
          backoffCapMs: 20,
        },
      }),
    )
    await controller.start()
    await until(() => controller?.getRuntime().verdict === 'ok')
    const frontPort = controller.getRuntime().frontPort ?? 0
    gate = new Promise<void>((r) => (release = r)) // every later lookup waits

    // The tunnel exits and relaunches: ready -> not-ready -> ready, the new check still pending.
    await until(() => controller?.getRuntime().state !== 'ready')
    expect(controller.getRuntime().verdict).toBe('unknown')
    await until(() => controller?.getRuntime().state === 'ready')
    expect(controller.getRuntime().verdict).toBe('unknown')
    expect((await socksConnect(frontPort, echoPort)).code).toBe(2)
    expect(controller.acquire('t', 'a')).toMatchObject({
      ok: false,
      reason: 'not-ready',
    })

    release()
    await until(() => controller?.getRuntime().verdict === 'ok')
    expect((await socksConnect(frontPort, echoPort)).code).toBe(0)
  })

  it('keeps the front port across restart()', async () => {
    const route = vpnRoute()
    controller = new RouteController(
      { ...route, route: { ...route.route, kind: 'home', config: {} } },
      deps(),
    )
    await controller.start()
    const before = controller.getRuntime().frontPort
    const url = controller.acquire('t', 'a')
    await controller.restart()
    expect(before).not.toBeNull()
    expect(controller.getRuntime().frontPort).toBe(before)
    expect(controller.acquire('t', 'a')).toEqual(url)
  })
})

describe('RouteController direct and home', () => {
  it('is ready at once with verdict home and offers its front', async () => {
    const route = vpnRoute()
    controller = new RouteController(
      { ...route, route: { ...route.route, kind: 'home', config: {} } },
      deps(),
    )
    await controller.start()
    expect(controller.getRuntime()).toMatchObject({
      state: 'ready',
      verdict: 'home',
    })
    expect(controller.acquire('t', 'a')).toMatchObject({ ok: true })
  })
})
