import { createServer, type Server } from 'node:http'
import { PassThrough } from 'node:stream'
import { CALLER_USERNAME_HEADER, type IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { createTerminalService, type TerminalService } from '../hub/terminal.js'
import type { OpenShell, TerminalSize } from '../reach/ssh-shell.js'
import { parseClientControl } from '../shared/terminal-protocol.js'
import { hostInput, hubFixture, keyOf } from './hub-fixture.js'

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

function spyLogger(): { logger: IScopedLogger; lines: { msg: string; meta?: unknown }[] } {
  const lines: { msg: string; meta?: unknown }[] = []
  const rec = (msg: string, o?: { meta?: unknown }): void => {
    lines.push({ msg, meta: o?.meta })
  }
  const logger: IScopedLogger = {
    debug: rec,
    info: rec,
    warn: rec,
    error: rec,
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

async function seed(reachNodeId: string) {
  const fx = hubFixture()
  const identity = await fx.hosts.saveIdentity({
    label: 'root',
    username: 'root',
    method: 'password',
    password: 'fixture-host-secret',
  })
  const host = await fx.hosts.createHost(
    hostInput({
      label: 'Box',
      address: 'box.example.com',
      reachNodeId,
      identityId: identity.id,
    }),
  )
  await fx.hosts.checkHostKey({ hostId: host.id })
  await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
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

  const fakeOpenShell: OpenShell = async (target, signIn, size) => {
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
          write: (chunk: Buffer, ...rest: unknown[]) => {
            shell.stdin.push(Buffer.from(chunk))
            return rest.length >= 0
          },
        }),
        resize: (s) => shell.sizes.push(s),
        close: () => {
          shell.closed += 1
        },
      },
    }
  }

  const connect = (query: string, user = 'alice'): WebSocket => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?${query}`, {
      headers: { [CALLER_USERNAME_HEADER]: user },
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
    overrides: { idleMs?: number; maxTerminals?: number } = {},
  ) {
    const { fx, host } = await seed(reachNodeId)
    const spy = spyLogger()
    service = createTerminalService({
      registry: fx.registry,
      vault: fx.vault,
      ledger: fx.ledger,
      logger: spy.logger,
      ownNodeId: 'hub',
      openShell: fakeOpenShell,
      ...overrides,
    })
    server = createServer()
    server.on('upgrade', (req, socket, head) => {
      void service.upgrade(req, socket, head)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const addr = server.address()
    if (addr === null || typeof addr === 'string') throw new Error('no port')
    port = addr.port
    return { host, lines: spy.lines }
  }

  beforeEach(() => {
    shells = []
    opened = []
  })
  afterEach(async () => {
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
    expect(close?.meta).toMatchObject({ hostId: host.id, user: 'alice', reason: 'exit' })
    expect(JSON.stringify(lines)).not.toContain('fixture-host-secret')
    expect(JSON.stringify(lines)).not.toContain('file-a')
    expect(shells[0]?.closed).toBe(1)
  })

  it('refuses a host not reached from the hub, by name, before any connect', async () => {
    const { host } = await start('node-02')
    const ws = connect(`hostId=${host.id}`)
    const frame = nextText(ws)
    const done = closed(ws)
    expect(await frame).toEqual({ type: 'error', reason: 'terminal-not-available-from-node' })
    expect(await done).toBe(1008)
    expect(opened).toHaveLength(0)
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
    expect(await nextText(second)).toEqual({ type: 'error', reason: 'too-many-terminals' })
    expect(opened).toHaveLength(1)
    const gone = closed(first)
    first.close()
    await gone
    await waitFor(() => service.active() === 0)
    const third = connect(`hostId=${host.id}`)
    await opening(third)
    await waitFor(() => shells.length === 2)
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
    const write = vi.fn(() => false)
    Object.assign(stream, { write })
    ws.send(Buffer.from('a'), { binary: true })
    await waitFor(() => write.mock.calls.length === 1)
    await new Promise((r) => setTimeout(r, 40))
    ws.send(Buffer.from('b'), { binary: true })
    await new Promise((r) => setTimeout(r, 80))
    expect(write).toHaveBeenCalledTimes(1)
    stream.emit('drain')
    await waitFor(() => write.mock.calls.length === 2)
  })
})
