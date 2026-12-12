import { PassThrough } from 'node:stream'
import type { IScopedLogger } from '@dominevo/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createReachProvider } from '../reach/reach-provider.js'
import { offerShell } from '../reach/shell-offer.js'
import { scanSshHostKey } from '../reach/ssh-connect.js'
import type { OpenLocalShell, TerminalSize } from '../reach/ssh-shell.js'
import { decodeAll } from './relay-frames.js'
import { silentLogger } from './hub-fixture.js'
import { nodeStreamsPair } from './node-streams-fixture.js'
import { type SshFixture, startSshFixture } from './ssh-server-fixture.js'
import { encodeFrame } from '../shared/terminal-relay-framing.js'

interface Line {
  readonly msg: string
  readonly tags: unknown
}

function recording(): { logger: IScopedLogger; lines: Line[] } {
  const lines: Line[] = []
  const rec =
    () =>
    (msg: string, o?: { tags?: unknown }): void => {
      lines.push({ msg, tags: o?.tags })
    }
  return { logger: { ...silentLogger(), info: rec(), warn: rec(), error: rec() }, lines }
}

const INPUT = {
  hostId: 'host-1',
  target: { address: '127.0.0.1', port: 1, pinnedSha256: `SHA256:${'a'.repeat(43)}` },
  signIn: { username: 'root', password: 'fixture-host-secret' },
  cols: 80,
  rows: 24,
}

function fakeShell() {
  const stream = new PassThrough()
  const sizes: TerminalSize[] = []
  const written: Buffer[] = []
  let closed = 0
  let accepts = true
  const realWrite = stream.write.bind(stream)
  const open: OpenLocalShell = async () => ({
    kind: 'shell',
    shell: {
      stream: Object.assign(stream, {
        write: (chunk: Buffer) => {
          written.push(Buffer.from(chunk))
          return accepts
        },
      }),
      resize: (s) => sizes.push(s),
      close: () => {
        closed += 1
      },
    },
  })
  return {
    open,
    stream,
    sizes,
    written,
    closed: () => closed,
    emit: (b: Buffer) => realWrite(b),
    setAccepts: (v: boolean) => {
      accepts = v
    },
  }
}

describe('shell offer, node side', () => {
  let server: SshFixture
  let pinnedSha256: string
  beforeAll(async () => {
    server = await startSshFixture([{ path: '/' }])
    const scan = await scanSshHostKey('127.0.0.1', server.port)
    if (scan.kind !== 'presented') throw new Error('scan failed')
    pinnedSha256 = scan.hostKey.sha256
  })
  afterAll(async () => {
    await server.close()
  })

  it('a changed host key sends no sign-in attempt and mints no offer', async () => {
    const pair = nodeStreamsPair()
    const log = recording()
    const before = server.authAttempts()
    const answer = await offerShell(
      { logger: log.logger, nodeId: 'node-02', nodeStreams: pair.node },
      {
        ...INPUT,
        target: {
          address: '127.0.0.1',
          port: server.port,
          pinnedSha256: `SHA256:${'B'.repeat(43)}`,
        },
        signIn: { username: server.username, password: server.password },
      },
    )
    expect(answer).toMatchObject({ kind: 'refused', reason: 'host-key-changed' })
    expect(server.authAttempts()).toBe(before)
    expect(pair.pending()).toBe(0)
    expect(JSON.stringify(log.lines)).not.toContain(server.password)
    expect(pinnedSha256).toMatch(/^SHA256:/)
  })

  it('an offer nobody takes closes the shell again, and says so', async () => {
    const pair = nodeStreamsPair()
    const log = recording()
    const shell = fakeShell()
    const answer = await offerShell(
      {
        logger: log.logger,
        nodeId: 'node-02',
        nodeStreams: pair.node,
        openShell: shell.open,
        // The offer is already past its expiry, so the node does not wait a TTL.
        now: () => Date.now() + 60_000,
      },
      INPUT,
    )
    expect(answer.kind).toBe('offer')
    for (let i = 0; i < 200 && shell.closed() === 0; i++)
      await new Promise((r) => setTimeout(r, 20))
    expect(shell.closed()).toBe(1)
    const line = log.lines.find((l) => l.msg.includes('was not taken'))
    expect(line?.tags).toEqual({ hostId: 'host-1', nodeId: 'node-02' })
  })

  it('relays output, a resize and the exit status, and every line names host and node', async () => {
    const pair = nodeStreamsPair()
    const log = recording()
    const shell = fakeShell()
    const answer = await offerShell(
      { logger: log.logger, nodeId: 'node-02', nodeStreams: pair.node, openShell: shell.open },
      INPUT,
    )
    if (answer.kind !== 'offer') throw new Error('refused')
    const opened = await pair.hub.open(answer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    const { stream } = opened.session
    const frames = decodeAll(stream)

    stream.write(encodeFrame({ type: 'data', payload: Buffer.from('ls\n') }))
    stream.write(encodeFrame({ type: 'resize', cols: 132, rows: 43 }))
    await new Promise((r) => setTimeout(r, 50))
    expect(shell.written.map((b) => b.toString())).toEqual(['ls\n'])
    expect(shell.sizes).toEqual([{ cols: 132, rows: 43 }])

    shell.emit(Buffer.from('out\n'))
    shell.stream.emit('exit', 5)
    shell.stream.destroy()
    const got = await frames
    expect(got.map((f) => f.type)).toEqual(['data', 'exit'])
    expect(got[1]).toEqual({ type: 'exit', code: 5, signal: null })
    for (const l of log.lines) expect(l.tags).toEqual({ hostId: 'host-1', nodeId: 'node-02' })
    expect(JSON.stringify(log.lines)).not.toContain('fixture-host-secret')
    expect(shell.closed()).toBe(1)
  })

  it('a hub that reads slowly holds the shell back (D447)', async () => {
    const pair = nodeStreamsPair()
    const shell = fakeShell()
    const answer = await offerShell(
      { logger: silentLogger(), nodeId: 'node-02', nodeStreams: pair.node, openShell: shell.open },
      INPUT,
    )
    if (answer.kind !== 'offer') throw new Error('refused')
    const opened = await pair.hub.open(answer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    opened.session.stream.pause()
    let chunks = 0
    shell.stream.on('data', () => {
      chunks += 1
    })
    // Fill past the pipe's buffer: the shell is paused, not read to the end.
    for (let i = 0; i < 400; i++) shell.emit(Buffer.alloc(64 * 1024, 1))
    await new Promise((r) => setTimeout(r, 100))
    expect(shell.stream.isPaused()).toBe(true)
    expect(chunks).toBeGreaterThan(0)
    opened.session.stream.resume()
  })

  it('a frame over the limit ends the session', async () => {
    const pair = nodeStreamsPair()
    const shell = fakeShell()
    const answer = await offerShell(
      { logger: silentLogger(), nodeId: 'node-02', nodeStreams: pair.node, openShell: shell.open },
      INPUT,
    )
    if (answer.kind !== 'offer') throw new Error('refused')
    const opened = await pair.hub.open(answer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    const header = Buffer.alloc(5)
    header.writeUInt8(1, 0)
    header.writeUInt32BE(64 * 1024 * 1024, 1)
    opened.session.stream.write(header)
    const end = await opened.session.ended
    expect(end.reason).toBe('error')
  })

  it('a node without the facility refuses by name', async () => {
    const answer = await offerShell(
      { logger: silentLogger(), nodeId: 'node-02', nodeStreams: undefined },
      INPUT,
    )
    expect(answer).toMatchObject({ kind: 'refused', reason: 'failed' })
  })

  it('the connector exposes all three stream offers on its own node-streams facility', async () => {
    const pair = nodeStreamsPair('node-02')
    const shell = fakeShell()
    const provider = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
      nodeId: 'node-02',
      nodeStreams: pair.node,
      openShell: shell.open,
    })
    const offered = await provider.sshOfferShell({
      hostId: 'host-1',
      target: INPUT.target,
      signIn: INPUT.signIn,
      cols: 80,
      rows: 24,
    })
    expect(offered).toMatchObject({
      kind: 'offer',
      offer: { nodeId: 'node-02', purpose: 'net-terminal' },
    })
    const bare = createReachProvider({ logger: silentLogger(), peerBytes: undefined })
    for (const answer of [
      await bare.sftpOfferDownloadStream({
        hostId: 'h',
        target: INPUT.target,
        signIn: INPUT.signIn,
        path: '/a',
      }),
      await bare.sftpOfferUploadStream({
        hostId: 'h',
        target: INPUT.target,
        signIn: INPUT.signIn,
        path: '/a',
      }),
    ])
      expect(answer).toMatchObject({ kind: 'refused', reason: 'failed' })
  })
})
