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
import { createTerminalService, type TerminalService } from '../hub/terminal.js'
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
        if (!isBinary) resolve(JSON.parse(d.toString()))
      })
    })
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
      idleMs?: number
      maxTerminals?: number
      maxTerminalsPerUser?: number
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
    const { vault = fx.vault, remote, ...limits } = overrides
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
      ws.close()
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

  it('ends a shell that moves no byte for the idle time, and a byte resets the clock', async () => {
    const { host, lines } = await start('hub', { idleMs: 150 })
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 80))
      ws.send(Buffer.from('x'), { binary: true })
    }
    expect(service.active()).toBe(1)
    const frame = nextText(ws)
    expect(await frame).toEqual({ type: 'error', reason: 'idle-timeout' })
    await waitFor(() => service.active() === 0)
    expect(shells[0]?.closed).toBe(1)
    expect(lines.some((l) => (l.meta as { reason?: string })?.reason === 'idle-timeout')).toBe(true)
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
    const gone = closed(first)
    first.close()
    await gone
    await waitFor(() => service.active() === 0)
    const third = connect(`hostId=${host.id}`)
    await opening(third)
    await waitFor(() => shells.length === 2)
  })

  it('bounds a person to two shells, counts only their own, and frees the slot when one closes', async () => {
    const { fx, host } = await start('hub', {})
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
      reason: 'too-many-terminals-for-user',
    })
    expect(opened).toHaveLength(2)
    // Another person's shells are not Alice's: Bob (an unconfirmed key on his host) is refused for that, never for her count.
    const bob = connect(`hostId=${bobHost.id}`, BOB)
    expect(await nextText(bob)).toEqual({
      type: 'error',
      reason: 'host-key-unknown',
    })
    const gone = closed(one)
    one.close()
    await gone
    await waitFor(() => service.active() === 1)
    const again = connect(`hostId=${host.id}`)
    await opening(again)
    await waitFor(() => shells.length === 3)
  })

  it('does not bound an administrator per user, only by the hub total', async () => {
    const { host } = await start('hub', { maxTerminalsPerUser: 1 }, { owner: ADMIN })
    for (let i = 0; i < 3; i++) await opening(connect(`hostId=${host.id}`, ADMIN))
    await waitFor(() => shells.length === 3)
    expect(service.active()).toBe(3)
  })

  it('closing the socket ends the shell', async () => {
    const { host, lines } = await start('hub')
    const ws = connect(`hostId=${host.id}`)
    await opening(ws)
    await waitFor(() => shells.length === 1)
    ws.close()
    await waitFor(() => shells[0]?.closed === 1)
    expect(lines.some((l) => (l.meta as { reason?: string })?.reason === 'socket-closed')).toBe(
      true,
    )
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
