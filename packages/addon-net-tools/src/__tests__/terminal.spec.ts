import { createServer, type Server } from 'node:http'
import { PassThrough } from 'node:stream'
import {
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  type CapCaller,
  type IScopedLogger,
  type NetReachShellOfferResult,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket, { WebSocketServer } from 'ws'
import { createTerminalService, deviceNameOf, type TerminalService } from '../hub/terminal.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { offerShell } from '../reach/shell-offer.js'
import type { OpenLocalShell, TerminalSize } from '../reach/ssh-shell.js'
import type { ReachPort } from '../reach-port.js'
import { parseClientControl } from '../shared/terminal-protocol.js'
import { ADMIN, ALICE, BOB, hostInput, hubFixture, keyOf } from './hub-fixture.js'
import { type NodeStreamsPair, nodeStreamsPair } from './node-streams-fixture.js'

interface FakeShell {
  /** What the remote shell reads (what the browser typed). */
  readonly stdin: Buffer[]
  readonly sizes: TerminalSize[]
  /** The stream the service holds: write() = remote output, 'exit' as ssh2 emits it. */
  readonly stream: PassThrough
  closed: number
  /** The remote side's input. */
  readonly remoteIn: PassThrough
  emitRemote(data: Buffer): void
}

type Frame = { readonly bin: string } | { readonly json: Record<string, unknown> }

interface FakeClock {
  now(): number
  schedule(fn: () => void, ms: number): () => void
  advance(ms: number): void
  /** Timers still waiting. */
  pending(): number
}

function fakeClock(): FakeClock {
  let t = 1_000_000
  let timers: { at: number; fn: () => void }[] = []
  return {
    now: () => t,
    schedule: (fn, ms) => {
      const entry = { at: t + ms, fn }
      timers = [...timers, entry]
      return () => {
        timers = timers.filter((e) => e !== entry)
      }
    },
    advance: (ms) => {
      t += ms
      const due = timers.filter((e) => e.at <= t)
      timers = timers.filter((e) => e.at > t)
      for (const e of due) e.fn()
    },
    pending: () => timers.length,
  }
}

interface LogLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly msg: string
  readonly meta?: unknown
  readonly tags?: unknown
}

function spyLogger(): { logger: IScopedLogger; lines: LogLine[] } {
  const lines: LogLine[] = []
  const rec =
    (level: LogLine['level']) =>
    (msg: string, o?: { meta?: unknown; tags?: unknown }): void => {
      lines.push({ level, msg, meta: o?.meta, tags: o?.tags })
    }
  const logger: IScopedLogger = {
    debug: rec('debug'),
    info: rec('info'),
    warn: rec('warn'),
    error: rec('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

interface SeedOptions {
  /** `false`: the host has no sign-in at all. */
  readonly withIdentity?: boolean
  /** `false`: the host key is never confirmed, so nothing is pinned. */
  readonly pinned?: boolean
  readonly sshEnabled?: boolean
  /** Whose host it is; the person the hub stamps on the socket must be this one to reach it. */
  readonly owner?: CapCaller
}

async function seed(reachNodeId: string, options: SeedOptions = {}) {
  const { withIdentity = true, pinned = true, sshEnabled = true, owner = ALICE } = options
  const fx = hubFixture()
  const as = fx.as(owner)
  const identity = await as.hosts.saveIdentity({
    label: 'root',
    username: 'root',
    method: 'password',
    password: 'fixture-host-secret',
  })
  const host = await as.hosts.createHost(
    hostInput({
      label: 'Box',
      address: 'box.example.com',
      reachNodeId,
      identityId: withIdentity ? identity.id : null,
      terminal: { ssh: sshEnabled },
    }),
  )
  if (pinned) {
    await as.hosts.checkHostKey({ hostId: host.id })
    await as.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
  }
  return { fx, host }
}

describe('terminal protocol', () => {
  it('parses a resize and refuses anything else', () => {
    expect(parseClientControl('{"type":"resize","cols":120,"rows":40}')).toEqual({
      type: 'resize',
      cols: 120,
      rows: 40,
    })
    expect(parseClientControl('{"type":"reboot"}')).toBeNull()
    expect(parseClientControl('{"type":"resize","cols":0,"rows":40}')).toBeNull()
    expect(parseClientControl('not json')).toBeNull()
  })
})

describe('terminal service', () => {
  let server: Server
  let service: TerminalService
  let port: number
  const sockets: WebSocket[] = []
  let shells: FakeShell[]
  let opened: { address: string; username: string; size: TerminalSize }[]
  /** What the fake channel's write() answers: false = the remote shell does not take the bytes. */
  let writeReturns: boolean
  let pair: NodeStreamsPair | undefined

  const fakeOpenShell: OpenLocalShell = async (target, signIn, size) => {
    opened.push({ address: target.address, username: signIn.username, size })
    const stream = new PassThrough()
    const remoteIn = new PassThrough()
    const realWrite = stream.write.bind(stream)
    // Duplex semantics of a channel: what the service writes is the shell's stdin.
    const shell: FakeShell = {
      stdin: [],
      sizes: [],
      stream,
      closed: 0,
      remoteIn,
      emitRemote: (data) => realWrite(data),
    }
    shells.push(shell)
    return {
      kind: 'shell',
      shell: {
        stream: Object.assign(stream, {
          write: (chunk: Buffer) => {
            shell.stdin.push(Buffer.from(chunk))
            return writeReturns
          },
        }),
        resize: (s) => shell.sizes.push(s),
        close: () => {
          shell.closed += 1
        },
      },
    }
  }

  /** The hub's gate has verified the session and written who it is; `null` is a socket it wrote nothing for. */
  const connect = (query: string, caller: CapCaller | null = ALICE): WebSocket => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?${query}`, {
      headers:
        caller === null
          ? {}
          : {
              [CALLER_USERNAME_HEADER]: caller.userId.replace('user-', ''),
              [CALLER_USER_ID_HEADER]: caller.userId,
              [CALLER_IS_ADMIN_HEADER]: caller.isAdmin ? '1' : '0',
            },
    })
    sockets.push(ws)
    return ws
  }
  const nextText = (ws: WebSocket): Promise<unknown> =>
    new Promise((resolve) => {
      ws.on('message', (d, isBinary) => {
        if (isBinary) return
        const frame: unknown = JSON.parse(d.toString())
        // The `session` frame opens every new shell; a spec that asks for the next frame wants the one after.
        if (
          typeof frame === 'object' &&
          frame !== null &&
          'type' in frame &&
          frame.type === 'session'
        )
          return
        resolve(frame)
      })
    })
  /** Every frame a socket receives, from its first, in order. */
  const track = (ws: WebSocket): Frame[] => {
    const frames: Frame[] = []
    ws.on('message', (d, isBinary) => {
      if (isBinary) frames.push({ bin: Buffer.from(d as Buffer).toString() })
      else frames.push({ json: JSON.parse(d.toString()) })
    })
    return frames
  }
  /** The client's own end: a `close` control, then the socket. */
  const endShell = async (ws: WebSocket): Promise<void> => {
    const done = closed(ws)
    ws.send(JSON.stringify({ type: 'close' }))
    await done
  }
  const closed = (ws: WebSocket): Promise<number> =>
    new Promise((resolve) => ws.once('close', (code) => resolve(code)))
  const opening = (ws: WebSocket): Promise<void> =>
    new Promise((resolve) => ws.once('open', () => resolve()))
  const waitFor = async (cond: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10))
    expect(cond()).toBe(true)
  }

  async function start(
    reachNodeId: string,
    overrides: {
      maxTerminals?: number
      maxTerminalsPerUser?: number
      maxTerminalsPerHost?: number
      graceMs?: number
      tailBytes?: number
      clock?: FakeClock
      vault?: IdentityVault
      /** The host is served from another node: its shell is offered as a node stream. */
      remote?: {
        readonly offline?: boolean
        readonly noStreams?: boolean
        /** What the node answers instead of offering its shell. */
        readonly answer?: NetReachShellOfferResult
      }
    } = {},
    seedOptions: SeedOptions = {},
  ) {
    const { fx, host } = await seed(reachNodeId, seedOptions)
    const spy = spyLogger()
    const { vault = fx.vault, remote, clock, ...limits } = overrides
    pair = nodeStreamsPair(reachNodeId)
    if (remote?.offline === true) fx.offline.add(reachNodeId)
    const reach: ReachPort = {
      ...fx.reach,
      // The node's own routine, over an in-memory stream: what the hub opens is what the node offered.
      sshOfferShell: async (nodeId, hostId, target, signIn, size) =>
        remote?.answer ??
        offerShell(
          { logger: spy.logger, nodeId, nodeStreams: pair?.node, openShell: fakeOpenShell },
          { hostId, target, signIn, cols: size.cols, rows: size.rows },
        ),
    }
    service = createTerminalService({
      registry: fx.registry,
      vault,
      ledger: fx.ledger,
      logger: spy.logger,
      ownNodeId: 'hub',
      openShell: fakeOpenShell,
      ...(remote?.noStreams === true ? {} : { reach, nodeStreams: pair.hub }),
      ...(clock !== undefined ? { now: clock.now, schedule: clock.schedule } : {}),
      ...limits,
    })
    server = createServer()
    server.on('upgrade', (req, socket, head) => {
      void service.upgrade(req, socket, head)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const addr = server.address()
    if (addr === null || typeof addr === 'string') throw new Error('no port')
    port = addr.port
    return { fx, host, lines: spy.lines }
  }

  beforeEach(() => {
    shells = []
    opened = []
    writeReturns = true
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    for (const ws of sockets.splice(0)) ws.terminate()
    service?.closeAll()
    await new Promise((r) => server?.close(r))
  })

  it('round-trips bytes both ways, applies a resize, and logs open and close with the user', async () => {
    const { host, lines } = await start('hub')
    const ws = connect(`hostId=${host.id}&cols=100&rows=30`)
    const received: Buffer[] = []
    ws.on('message', (d, isBinary) => {
      if (isBinary) received.push(Buffer.from(d as Buffer))
    })
    await opening(ws)
    await waitFor(() => shells.length === 1)
    expect(opened[0]).toEqual({
      address: 'box.example.com',
      username: 'root',
      size: { cols: 100, rows: 30 },
    })
    ws.send(Buffer.from('ls\n'), { binary: true })
    await waitFor(() => shells[0]?.stdin.length === 1)
    expect(shells[0]?.stdin[0]?.toString()).toBe('ls\n')

    shells[0]?.emitRemote(Buffer.from('file-a\n'))
    await waitFor(() => received.length === 1)
    expect(received[0]?.toString()).toBe('file-a\n')

    ws.send(JSON.stringify({ type: 'resize', cols: 132, rows: 43 }))
    await waitFor(() => shells[0]?.sizes.length === 1)
    expect(shells[0]?.sizes[0]).toEqual({ cols: 132, rows: 43 })

    // The shell ends: an exit frame, then the socket closes.
    const frame = nextText(ws)
    const done = closed(ws)
    shells[0]?.stream.emit('exit', 3)
    shells[0]?.stream.destroy()
    expect(await frame).toEqual({ type: 'exit', code: 3 })
    expect(await done).toBe(1000)
    const close = lines.find((l) => l.msg === 'net-terminal: closed')
    expect(close?.meta).toMatchObject({
      user: 'alice',
      reason: 'exit',
    })
    expect(close?.tags).toEqual({ hostId: host.id, nodeId: 'hub' })
    expect(JSON.stringify(lines)).not.toContain('fixture-host-secret')
    expect(JSON.stringify(lines)).not.toContain('file-a')
    expect(shells[0]?.closed).toBe(1)
  })

  describe('a host reached from another node', () => {
    it('names a node that is not there, before the keychain is read and before any shell is asked for', async () => {
      const resolve = vi.fn<IdentityVault['resolve']>()
      const fx = hubFixture()
      const vault: IdentityVault = { ...fx.vault, resolve }
      const { host, fx: seeded } = await start('node-02', { vault, remote: { offline: true } })
      const ws = connect(`hostId=${host.id}`)
      expect(await nextText(ws)).toEqual({ type: 'error', reason: 'node-offline' })
      expect(await closed(ws)).toBe(1008)
      expect(resolve).not.toHaveBeenCalled()
      expect(seeded.calls.filter((c) => c.op === 'shell')).toEqual([])
      expect(opened).toHaveLength(0)
    })

    it('is refused by name where the hub has no node-streams facility, before any connect', async () => {
      const { host } = await start('node-02', { remote: { noStreams: true } })
      const ws = connect(`hostId=${host.id}`)
      expect(await nextText(ws)).toEqual({ type: 'error', reason: 'node-streams-unavailable' })
      expect(opened).toHaveLength(0)
    })

    it('opens the shell ON the node and relays bytes, a resize and the exit code through the real framing', async () => {
      const { host, lines } = await start('node-02')
      const ws = connect(`hostId=${host.id}&cols=90&rows=25`)
      const received: Buffer[] = []
      ws.on('message', (d, isBinary) => {
        if (isBinary) received.push(Buffer.from(d as Buffer))
      })
      await opening(ws)
      await waitFor(() => shells.length === 1)
      // The node opened it, with the size the browser asked for.
      expect(opened[0]).toEqual({
        address: 'box.example.com',
        username: 'root',
        size: { cols: 90, rows: 25 },
      })
      ws.send(Buffer.from('uptime\n'), { binary: true })
      await waitFor(() => shells[0]?.stdin.length === 1)
      expect(shells[0]?.stdin[0]?.toString()).toBe('uptime\n')

      shells[0]?.emitRemote(Buffer.from('up 3 days\n'))
      await waitFor(() => received.length === 1)
      expect(received[0]?.toString()).toBe('up 3 days\n')

      ws.send(JSON.stringify({ type: 'resize', cols: 140, rows: 50 }))
      await waitFor(() => shells[0]?.sizes.length === 1)
      expect(shells[0]?.sizes[0]).toEqual({ cols: 140, rows: 50 })

      const frame = nextText(ws)
      const done = closed(ws)
      shells[0]?.stream.emit('exit', 7)
      shells[0]?.stream.destroy()
      expect(await frame).toEqual({ type: 'exit', code: 7 })
      expect(await done).toBe(1000)
      const close = lines.find((l) => l.msg === 'net-terminal: closed')
      expect(close?.tags).toEqual({ hostId: host.id, nodeId: 'node-02' })
      expect(JSON.stringify(lines)).not.toContain('fixture-host-secret')
      expect(JSON.stringify(lines)).not.toContain('up 3 days')
      await waitFor(() => shells[0]?.closed === 1)
    })

    it('relays a refusal the node answers, and names the code of a stream the hub cannot open', async () => {
      const refused = await start('node-02', {
        remote: { answer: { kind: 'refused', reason: 'sign-in-failed', detail: 'bad password' } },
      })
      expect(await nextText(connect(`hostId=${refused.host.id}`))).toMatchObject({
        type: 'error',
        reason: 'sign-in-failed',
      })
      service.closeAll()
      await new Promise((r) => server.close(r))
      const gone = await start('node-02', {
        remote: {
          answer: {
            kind: 'offer',
            offer: {
              offerId: 'never-made',
              nodeId: 'node-02',
              addonId: '@dominevo/addon-net-tools',
              purpose: 'net-terminal',
              expiresAtMs: 1,
            },
          },
        },
      })
      expect(await nextText(connect(`hostId=${gone.host.id}`))).toMatchObject({
        type: 'error',
        reason: 'ticket-unknown',
      })
    })

    it('a slow shell on the node holds back the keystrokes behind it (D447)', async () => {
      const { host } = await start('node-02')
      const ws = connect(`hostId=${host.id}`)
      await opening(ws)
      await waitFor(() => shells.length === 1)
      writeReturns = false
      ws.send(Buffer.from('a'), { binary: true })
      await waitFor(() => shells[0]?.stdin.length === 1)
      await new Promise((r) => setTimeout(r, 40))
      ws.send(Buffer.from('b'), { binary: true })
      await new Promise((r) => setTimeout(r, 80))
      expect(shells[0]?.stdin).toHaveLength(1)
      writeReturns = true
      shells[0]?.stream.emit('drain')
      await waitFor(() => shells[0]?.stdin.length === 2)
    })

    it('closing the socket closes the shell on the node', async () => {
      const { host } = await start('node-02')
      const ws = connect(`hostId=${host.id}`)
      await opening(ws)
      await waitFor(() => shells.length === 1)
      await endShell(ws)
      await waitFor(() => shells[0]?.closed === 1)
    })
  })

  it('refuses an unknown control and ends the shell', async () => {
    const { host } = await start('hub')
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    const frame = nextText(ws)
    const done = closed(ws)
    ws.send(JSON.stringify({ type: 'reboot' }))
    expect(await frame).toEqual({ type: 'error', reason: 'bad-control' })
    expect(await done).toBe(1003)
    expect(shells[0]?.closed).toBe(1)
  })

  describe('a socket that is asked whether it is still there (planning#1516)', () => {
    const PING_MS = 30_000
    /** One ping answered: a byte sent after the ping has reached the shell, so the pong before it was read. */
    const answerOnePing = async (ws: WebSocket, clock: FakeClock): Promise<void> => {
      const pinged = new Promise<void>((resolve) => ws.once('ping', () => resolve()))
      const before = shells[0]?.stdin.length ?? 0
      clock.advance(PING_MS)
      await pinged
      ws.send(Buffer.from('.'), { binary: true })
      await waitFor(() => (shells[0]?.stdin.length ?? 0) === before + 1)
    }
    const dialed = async (hostId: string): Promise<WebSocket> => {
      const ws = connect(`hostId=${hostId}`)
      await opening(ws)
      await waitFor(() => service.listShells('user-alice').shells.length === 1)
      return ws
    }

    it('never cuts a socket that keeps answering, however long the prompt stays silent', async () => {
      const clock = fakeClock()
      const { host, lines } = await start('hub', { clock })
      const ws = await dialed(host.id)
      for (let i = 0; i < 6; i++) await answerOnePing(ws, clock)
      expect(service.active()).toBe(1)
      expect(shells[0]?.closed).toBe(0)
      expect(service.listShells('user-alice').shells[0]?.attached).toBe(true)
      expect(lines.some((l) => l.msg === 'net-terminal: socket silent')).toBe(false)
      expect(lines.some((l) => l.msg === 'net-terminal: closed')).toBe(false)
    })

    it('cuts a socket that stopped answering and holds its shell for the hour like any dropped one', async () => {
      const clock = fakeClock()
      const { host, lines } = await start('hub', { clock })
      const ws = await dialed(host.id)
      // The device vanished: it reads nothing any more, and sends no close.
      ws.pause()
      clock.advance(PING_MS)
      expect(service.listShells('user-alice').shells[0]?.attached).toBe(true)
      clock.advance(PING_MS)
      const held = service.listShells('user-alice').shells[0]
      expect(held?.attached).toBe(false)
      expect(held?.detachedUntil).toBe(clock.now() + 3_600_000)
      expect(shells[0]?.closed).toBe(0)
      expect(lines.some((l) => l.msg === 'net-terminal: socket silent')).toBe(true)
      // Only the hour is left running: the ping of the cut socket is gone.
      expect(clock.pending()).toBe(1)
      clock.advance(3_600_000)
      expect(service.active()).toBe(0)
    })

    it('stops asking when the shell ends', async () => {
      const clock = fakeClock()
      const { host } = await start('hub', { clock })
      const ws = await dialed(host.id)
      expect(clock.pending()).toBe(1)
      const done = closed(ws)
      ws.send(JSON.stringify({ type: 'close' }))
      await done
      expect(service.active()).toBe(0)
      expect(clock.pending()).toBe(0)
    })

    it('stops asking a socket whose device dropped it', async () => {
      const clock = fakeClock()
      const { host } = await start('hub', { clock })
      const ws = await dialed(host.id)
      ws.terminate()
      await waitFor(() => service.listShells('user-alice').shells[0]?.attached === false)
      // The hour, and nothing else.
      expect(clock.pending()).toBe(1)
    })

    it('stops asking the socket another device took the shell from, and asks the new one', async () => {
      const clock = fakeClock()
      const { host } = await start('hub', { clock })
      const first = await dialed(host.id)
      const sessionId = service.listShells('user-alice').shells[0]?.sessionId ?? ''
      const gone = closed(first)
      const second = connect(`sessionId=${sessionId}`)
      await opening(second)
      await gone
      expect(clock.pending()).toBe(1)
      for (let i = 0; i < 3; i++) await answerOnePing(second, clock)
      expect(service.listShells('user-alice').shells[0]?.attached).toBe(true)
    })
  })

  it('refuses a shell beyond the cap and frees the slot when one closes', async () => {
    const { host } = await start('hub', { maxTerminals: 1 })
    const first = connect(`hostId=${host.id}`)
    await opening(first)
    await waitFor(() => shells.length === 1)
    const second = connect(`hostId=${host.id}`)
    expect(await nextText(second)).toEqual({
      type: 'error',
      reason: 'too-many-terminals',
    })
    expect(opened).toHaveLength(1)
    await endShell(first)
    await waitFor(() => service.active() === 0)
    const third = connect(`hostId=${host.id}`)
    await opening(third)
    await waitFor(() => shells.length === 2)
  })

  it('bounds a person to four shells, counts only their own, and frees the slot when one closes', async () => {
    const { fx, host } = await start('hub', { maxTerminalsPerUser: 2 })
    const bobHost = await fx.as(BOB).hosts.createHost(
      hostInput({
        label: 'Bob box',
        address: 'bob.example.com',
        reachNodeId: 'hub',
        terminal: { ssh: true },
      }),
    )
    const one = connect(`hostId=${host.id}`)
    const two = connect(`hostId=${host.id}`)
    await opening(one)
    await opening(two)
    await waitFor(() => shells.length === 2)
    const third = connect(`hostId=${host.id}`)
    expect(await nextText(third)).toEqual({
      type: 'error',
      reason: 'too-many-terminals-user',
    })
    expect(opened).toHaveLength(2)
    // Another person's shells are not Alice's: Bob (an unconfirmed key on his host) is refused for that, never for her count.
    const bob = connect(`hostId=${bobHost.id}`, BOB)
    expect(await nextText(bob)).toEqual({
      type: 'error',
      reason: 'host-key-unknown',
    })
    await endShell(one)
    await waitFor(() => service.active() === 1)
    const again = connect(`hostId=${host.id}`)
    await opening(again)
    await waitFor(() => shells.length === 3)
  })

  it('bounds an administrator per user as well', async () => {
    const { host } = await start('hub', { maxTerminalsPerUser: 1 }, { owner: ADMIN })
    await opening(connect(`hostId=${host.id}`, ADMIN))
    await waitFor(() => shells.length === 1)
    expect(await nextText(connect(`hostId=${host.id}`, ADMIN))).toEqual({
      type: 'error',
      reason: 'too-many-terminals-user',
    })
  })

  it('a close control ends the shell at once', async () => {
    const { host, lines } = await start('hub')
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    await endShell(ws)
    await waitFor(() => shells[0]?.closed === 1)
    expect(service.active()).toBe(0)
    expect(lines.some((l) => (l.meta as { reason?: string })?.reason === 'client-close')).toBe(true)
    expect(lines.some((l) => l.msg === 'net-terminal: detached')).toBe(false)
  })

  it('stops reading the socket while the shell does not take bytes (D447)', async () => {
    const { host } = await start('hub')
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    const stream = shells[0]?.stream
    if (stream === undefined) throw new Error('no shell')
    writeReturns = false
    ws.send(Buffer.from('a'), { binary: true })
    await waitFor(() => shells[0]?.stdin.length === 1)
    await new Promise((r) => setTimeout(r, 40))
    ws.send(Buffer.from('b'), { binary: true })
    await new Promise((r) => setTimeout(r, 80))
    expect(shells[0]?.stdin).toHaveLength(1)
    writeReturns = true
    stream.emit('drain')
    await waitFor(() => shells[0]?.stdin.length === 2)
  })

  describe('a shell held after its socket drops (planning#1247)', () => {
    const jsonOf = (frames: Frame[]): Record<string, unknown>[] =>
      frames.flatMap((f) => ('json' in f ? [f.json] : []))
    const bytesOf = (frames: Frame[]): string =>
      frames.map((f) => ('bin' in f ? f.bin : '')).join('')
    /** Dial, wait for the shell, and read the session id the first frame carries. */
    const dialShell = async (hostId: string, query = '') => {
      const ws = connect(`hostId=${hostId}${query}`)
      const frames = track(ws)
      await opening(ws)
      await waitFor(() => jsonOf(frames).some((j) => j.type === 'session'))
      const first = jsonOf(frames)[0]
      const sessionId = String(first?.sessionId)
      return { ws, frames, sessionId, first }
    }
    /** The client drops the socket: no control frame. */
    const drop = async (ws: WebSocket, sessionId: string): Promise<void> => {
      ws.terminate()
      await waitFor(
        () =>
          service.listShells('user-alice').shells.find((x) => x.sessionId === sessionId)
            ?.attached === false,
      )
    }
    const reattach = async (sessionId: string, size = 'cols=100&rows=30', caller = ALICE) => {
      const ws = connect(`sessionId=${sessionId}&${size}`, caller)
      const frames = track(ws)
      return { ws, frames }
    }

    it('a new dial answers with the session frame first, then behaves as before', async () => {
      const { host } = await start('hub')
      const { first, sessionId } = await dialShell(host.id, '&cols=100&rows=30')
      expect(first).toEqual({
        type: 'session',
        sessionId,
        graceMs: 3_600_000,
        tailBytes: 262_144,
        limits: { perHost: 3, perUser: 4, hub: 8 },
      })
      expect(sessionId.length).toBeGreaterThanOrEqual(32)
      expect(opened[0]?.size).toEqual({ cols: 100, rows: 30 })
    })

    it('detaches on a dropped socket, then a re-attach replays the tail and resizes the pty', async () => {
      const { host } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      // The shell is held: not closed, still counted.
      expect(shells[0]?.closed).toBe(0)
      expect(service.active()).toBe(1)
      shells[0]?.emitRemote(Buffer.from('secret output one\n'))
      const again = await reattach(sessionId)
      await waitFor(() => jsonOf(again.frames).some((j) => j.type === 'attached'))
      expect(bytesOf(again.frames)).toBe('secret output one\n')
      expect(jsonOf(again.frames)).toEqual([
        { type: 'attached', sessionId, replayedBytes: 18, truncated: false },
      ])
      expect(shells[0]?.sizes.at(-1)).toEqual({ cols: 100, rows: 30 })
      // Live again: new output reaches the new socket.
      shells[0]?.emitRemote(Buffer.from('live\n'))
      await waitFor(() => bytesOf(again.frames).endsWith('live\n'))
    })

    it('flags a tail that overflowed the ring, dropping the oldest bytes', async () => {
      const { host } = await start('hub', { tailBytes: 16 })
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      shells[0]?.emitRemote(Buffer.from('AAAAAAAAAA'))
      shells[0]?.emitRemote(Buffer.from('0123456789'))
      const again = await reattach(sessionId)
      await waitFor(() => jsonOf(again.frames).some((j) => j.type === 'attached'))
      expect(bytesOf(again.frames)).toBe('AAAAAA0123456789')
      expect(jsonOf(again.frames)[0]).toMatchObject({ replayedBytes: 16, truncated: true })
    })

    it('ends a held shell when the grace passes, and a re-attach is then session-gone', async () => {
      const clock = fakeClock()
      const { host, lines } = await start('hub', { clock })
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      expect(
        service.listShells('user-alice').shells.find((x) => x.sessionId === sessionId)
          ?.detachedUntil,
      ).toBe(clock.now() + 3_600_000)
      clock.advance(3_599_999)
      expect(service.active()).toBe(1)
      clock.advance(1)
      expect(service.active()).toBe(0)
      expect(shells[0]?.closed).toBe(1)
      const again = await reattach(sessionId)
      await waitFor(() => jsonOf(again.frames).length === 1)
      expect(jsonOf(again.frames)).toEqual([{ type: 'error', reason: 'session-gone' }])
      expect(lines.some((l) => (l.meta as { reason?: string })?.reason === 'grace-expired')).toBe(
        true,
      )
    })

    it('a re-attach cancels the grace: the shell outlives the original window', async () => {
      const clock = fakeClock()
      const { host } = await start('hub', { clock })
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      const again = await reattach(sessionId)
      await waitFor(() => jsonOf(again.frames).some((j) => j.type === 'attached'))
      clock.advance(3_600_001)
      expect(service.active()).toBe(1)
      expect(shells[0]?.closed).toBe(0)
    })

    it('closeAll ends a held shell', async () => {
      const { host } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      service.closeAll()
      expect(service.active()).toBe(0)
      expect(shells[0]?.closed).toBe(1)
    })

    it('refuses a re-attach by anyone but the owner, an administrator included', async () => {
      const { host } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      for (const who of [BOB, ADMIN]) {
        const again = await reattach(sessionId, 'cols=80&rows=24', who)
        await waitFor(() => jsonOf(again.frames).length === 1)
        expect(jsonOf(again.frames)).toEqual([{ type: 'error', reason: 'session-not-yours' }])
      }
      expect(shells[0]?.closed).toBe(0)
      expect(service.active()).toBe(1)
    })

    it('counts a held shell against the per-host limit', async () => {
      const { host } = await start('hub', { maxTerminalsPerHost: 1 })
      const held = await dialShell(host.id)
      await drop(held.ws, held.sessionId)
      expect(await nextText(connect(`hostId=${host.id}`))).toEqual({
        type: 'error',
        reason: 'too-many-terminals-host',
      })
      expect(opened).toHaveLength(1)
    })

    it('counts a held shell against the per-user limit, on another host of the same person', async () => {
      const { fx, host } = await start('hub', { maxTerminalsPerUser: 1 })
      const second = await fx.as(ALICE).hosts.createHost(
        hostInput({
          label: 'Two',
          address: 'two.example.com',
          reachNodeId: 'hub',
          terminal: { ssh: true },
        }),
      )
      const one = await dialShell(host.id)
      await drop(one.ws, one.sessionId)
      expect(await nextText(connect(`hostId=${second.id}`))).toEqual({
        type: 'error',
        reason: 'too-many-terminals-user',
      })
    })

    it('counts a held shell against the hub limit', async () => {
      const { host } = await start('hub', { maxTerminals: 1 })
      const held = await dialShell(host.id)
      await drop(held.ws, held.sessionId)
      expect(await nextText(connect(`hostId=${host.id}`))).toEqual({
        type: 'error',
        reason: 'too-many-terminals',
      })
    })

    it('takes over: the old socket gets taken-over and closes, the new one gets the shell', async () => {
      const { host } = await start('hub')
      const { ws, frames: oldFrames, sessionId } = await dialShell(host.id)
      const oldClosed = closed(ws)
      const next = await reattach(sessionId)
      await waitFor(() => jsonOf(next.frames).some((j) => j.type === 'attached'))
      await oldClosed
      expect(jsonOf(oldFrames)).toContainEqual({ type: 'error', reason: 'taken-over' })
      // The old socket's close did not detach the shell the new socket holds.
      expect(service.listShells('user-alice').shells[0]?.attached).toBe(true)
      shells[0]?.emitRemote(Buffer.from('to-new'))
      await waitFor(() => bytesOf(next.frames) === 'to-new')
      expect(bytesOf(oldFrames)).toBe('')
      expect(shells[0]?.closed).toBe(0)
    })

    it('a shell that exits while detached gives tail, exit, close once, then session-gone', async () => {
      const { host } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      shells[0]?.emitRemote(Buffer.from('bye\n'))
      shells[0]?.stream.emit('exit', 5)
      shells[0]?.stream.destroy()
      await waitFor(() => service.listShells('user-alice').shells[0]?.exited !== undefined)
      expect(service.listShells('user-alice').shells[0]?.exited).toEqual({ code: 5 })
      // Held, and still counted, until the tail has been replayed.
      expect(service.active()).toBe(1)
      const again = await reattach(sessionId)
      expect(await closed(again.ws)).toBe(1000)
      expect(bytesOf(again.frames)).toBe('bye\n')
      expect(jsonOf(again.frames).map((j) => j.type)).toEqual(['attached', 'exit'])
      expect(jsonOf(again.frames)[1]).toEqual({ type: 'exit', code: 5 })
      expect(service.active()).toBe(0)
      const gone = await reattach(sessionId)
      await waitFor(() => jsonOf(gone.frames).length === 1)
      expect(jsonOf(gone.frames)).toEqual([{ type: 'error', reason: 'session-gone' }])
    })

    it('names the device a shell is open on, and a re-attach from another device renames it', async () => {
      const { host } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id, '&device=Phone%20in%20the%20hall')
      const mine = () =>
        service.listShells('user-alice').shells.find((x) => x.sessionId === sessionId)
      expect(mine()?.deviceName).toBe('Phone in the hall')
      await drop(ws, sessionId)
      expect(mine()?.deviceName).toBe('Phone in the hall')
      const again = await reattach(sessionId, 'cols=100&rows=30&device=Desk%20computer')
      await waitFor(() => jsonOf(again.frames).some((j) => j.type === 'attached'))
      expect(mine()?.deviceName).toBe('Desk computer')
    })

    it('a shell dialled without a device name has none, and a name is cut to plain bounded text', async () => {
      const { host } = await start('hub')
      const plain = await dialShell(host.id)
      const long = await dialShell(
        host.id,
        `&device=${encodeURIComponent(`  a\u0007b\n${'x'.repeat(200)}`)}`,
      )
      const of = (id: string) =>
        service.listShells('user-alice').shells.find((x) => x.sessionId === id)
      expect(of(plain.sessionId)).toBeDefined()
      expect('deviceName' in (of(plain.sessionId) ?? {})).toBe(false)
      expect(of(long.sessionId)?.deviceName).toBe(`ab${'x'.repeat(62)}`)
    })

    it('a device name keeps nothing that hides or reorders what the owner reads, and never ends on half a character', () => {
      // A direction override, a zero-width space, a C1 control and a soft hyphen: none is plain text.
      expect(deviceNameOf('Phone\u202Egnp.exe\u200B\u0085\u00AD')).toBe('Phonegnp.exe')
      // 63 letters then a two-unit character: the cut falls after it, not inside it.
      const cut = deviceNameOf(`${'x'.repeat(63)}\u{1F4F1}tail`) ?? ''
      expect([...cut]).toHaveLength(64)
      expect(cut.endsWith('\u{1F4F1}')).toBe(true)
      // A name cut inside a character cannot be encoded at all.
      expect(() => encodeURIComponent(cut)).not.toThrow()
      // Half a character sent on its own is dropped, not stored.
      expect(deviceNameOf('a\uD83Db')).toBe('ab')
      expect(deviceNameOf('\u200B\u202E')).toBeNull()
    })

    it('lets the owner list and close their shells, and nobody else', async () => {
      const { host } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id)
      const list = service.listShells('user-alice')
      expect(list.limits).toEqual({ perHost: 3, perUser: 4, hub: 8 })
      expect(list.inUse).toEqual({ user: 1, hub: 1 })
      expect(list.shells[0]).toMatchObject({ sessionId, hostId: host.id, attached: true })
      expect(service.listShells('user-bob').shells).toEqual([])
      expect(service.closeShell('user-bob', sessionId)).toBe(false)
      const done = closed(ws)
      expect(service.closeShell('user-alice', sessionId)).toBe(true)
      await done
      expect(shells[0]?.closed).toBe(1)
      expect(service.closeShell('user-alice', sessionId)).toBe(false)
    })

    it('logs the lifecycle without the output or the full session id', async () => {
      const { host, lines } = await start('hub')
      const { ws, sessionId } = await dialShell(host.id)
      await drop(ws, sessionId)
      shells[0]?.emitRemote(Buffer.from('top-secret-output'))
      const again = await reattach(sessionId)
      await waitFor(() => jsonOf(again.frames).some((j) => j.type === 'attached'))
      const next = await reattach(sessionId)
      await waitFor(() => jsonOf(next.frames).some((j) => j.type === 'attached'))
      await endShell(next.ws)
      const msgs = lines.map((l) => l.msg)
      for (const m of [
        'net-terminal: opened',
        'net-terminal: detached',
        'net-terminal: re-attached',
        'net-terminal: taken over',
        'net-terminal: closed',
      ])
        expect(msgs).toContain(m)
      expect(JSON.stringify(lines)).not.toContain(sessionId)
      expect(JSON.stringify(lines)).not.toContain('top-secret-output')
    })
  })

  describe('refusals before any connect', () => {
    const refused = async (ws: WebSocket, reason: string): Promise<void> => {
      const frame = nextText(ws)
      const done = closed(ws)
      expect(await frame).toEqual({ type: 'error', reason })
      expect(await done).toBe(1008)
      expect(opened).toHaveLength(0)
    }

    it('refuses an unknown host', async () => {
      await start('hub')
      await refused(connect('hostId=no-such-host'), 'unknown-host')
    })

    it('refuses a socket the hub wrote no caller on, named, before any record or secret is read', async () => {
      const resolve = vi.fn<IdentityVault['resolve']>()
      const fx = hubFixture()
      const { host, lines } = await start('hub', {
        vault: { ...fx.vault, resolve },
      })
      await refused(connect(`hostId=${host.id}`, null), 'no-caller')
      expect(resolve).not.toHaveBeenCalled()
      expect(lines.find((l) => l.msg === 'net-terminal: closed')?.meta).toMatchObject({
        reason: 'refused:no-caller',
      })
    })

    it("refuses another person's host as unknown, before the keychain is touched", async () => {
      const resolve = vi.fn<IdentityVault['resolve']>()
      const fx = hubFixture()
      const { host } = await start('hub', { vault: { ...fx.vault, resolve } })
      await refused(connect(`hostId=${host.id}`, BOB), 'unknown-host')
      await refused(connect(`hostId=${host.id}`, ADMIN), 'unknown-host')
      expect(resolve).not.toHaveBeenCalled()
    })

    it('refuses a request that names no host', async () => {
      await start('hub')
      await refused(connect('cols=80'), 'bad-request')
    })

    it('refuses a host with ssh switched off', async () => {
      const { host } = await start('hub', {}, { sshEnabled: false })
      await refused(connect(`hostId=${host.id}`), 'ssh-not-enabled')
    })

    it('refuses an unpinned host without reading the keychain or connecting', async () => {
      const resolve = vi.fn<IdentityVault['resolve']>()
      const fx = hubFixture()
      const vault: IdentityVault = { ...fx.vault, resolve }
      const { host } = await start('hub', { vault }, { pinned: false })
      await refused(connect(`hostId=${host.id}`), 'host-key-unknown')
      expect(resolve).not.toHaveBeenCalled()
    })

    it('refuses a host with no sign-in', async () => {
      const { host } = await start('hub', {}, { withIdentity: false })
      await refused(connect(`hostId=${host.id}`), 'no-sign-in')
    })

    it('refuses a host whose sign-in the keychain cannot serve now', async () => {
      const fx = hubFixture()
      const vault: IdentityVault = {
        ...fx.vault,
        resolve: async () => ({
          kind: 'unavailable',
          detail: 'keychain locked',
        }),
      }
      const { host } = await start('hub', { vault })
      await refused(connect(`hostId=${host.id}`), 'sign-in-unavailable')
    })
  })

  it('pauses the shell while the socket holds too much, and resumes under the low mark (D447)', async () => {
    const { host, lines } = await start('hub')
    // The service's own socket, taken as the upgrade hands it over: drive its buffer and its
    // send callback.
    let buffered = 0
    const sendCallbacks: (() => void)[] = []
    const handleUpgrade = WebSocketServer.prototype.handleUpgrade
    vi.spyOn(WebSocketServer.prototype, 'handleUpgrade').mockImplementation(function (
      this: WebSocketServer,
      req,
      socket,
      head,
      cb,
    ) {
      handleUpgrade.call(this, req, socket, head, (serverWs, request) => {
        Object.defineProperty(serverWs, 'bufferedAmount', {
          get: () => buffered,
        })
        vi.spyOn(serverWs, 'send').mockImplementation((...args: unknown[]) => {
          const done = args[2]
          if (typeof done === 'function')
            sendCallbacks.push(() => Reflect.apply(done, undefined, []))
        })
        cb(serverWs, request)
      })
    })
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    // The shell's output is wired only once the service logged the shell as opened.
    await waitFor(() => lines.some((l) => l.msg === 'net-terminal: opened'))
    const stream = shells[0]?.stream
    if (stream === undefined) throw new Error('no shell')

    buffered = 2 << 20 // above the 1 MiB high-water mark
    shells[0]?.emitRemote(Buffer.from('burst'))
    await waitFor(() => sendCallbacks.length === 1)
    expect(stream.isPaused()).toBe(true)

    buffered = 1 << 19 // drained below high water but still above the 256 KiB low mark
    sendCallbacks[0]?.()
    expect(stream.isPaused()).toBe(true)

    buffered = 0
    sendCallbacks[0]?.()
    expect(stream.isPaused()).toBe(false)
  })

  it('logs a frame over the cap as a protocol violation, not a plain close', async () => {
    const { host, lines } = await start('hub')
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    const done = closed(ws)
    ws.send(Buffer.alloc((1 << 20) + 1), { binary: true })
    expect(await done).toBe(1009)
    await waitFor(() => service.active() === 0)
    const line = lines.find((l) => l.msg === 'net-terminal: closed')
    expect(line?.level).toBe('warn')
    expect(line?.meta).toMatchObject({ reason: 'protocol-violation' })
    expect(shells[0]?.closed).toBe(1)
  })
})
