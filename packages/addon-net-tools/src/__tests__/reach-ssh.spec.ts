import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Readable } from 'node:stream'
import type { AddonPeerBytes, PeerBytesHandler } from '@dominevo/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createReachProvider } from '../reach/reach-provider.js'
import { sftpList, sftpOpenRead, sftpStatFile } from '../reach/sftp.js'
import { scanSshHostKey } from '../reach/ssh-connect.js'
import { silentLogger } from './hub-fixture.js'
import { type SshFixture, startSshFixture } from './ssh-server-fixture.js'

const PAYLOAD = randomBytes(300_000)
const OTHER_KEY = `SHA256:${'A'.repeat(43)}`

async function drain(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

describe('net-reach over a real SSH server', () => {
  let server: SshFixture
  let pinnedSha256: string

  beforeAll(async () => {
    server = await startSshFixture([
      { path: '/' },
      { path: '/share' },
      { path: '/share/configs' },
      { path: '/share/notes.txt', bytes: Buffer.from('kickoff notes\n') },
      { path: '/share/dump.bin', bytes: PAYLOAD },
    ])
    const scan = await scanSshHostKey('127.0.0.1', server.port)
    if (scan.kind !== 'presented') throw new Error(`scan failed: ${scan.detail}`)
    pinnedSha256 = scan.hostKey.sha256
  })
  afterAll(async () => {
    await server.close()
  })

  const target = (sha256: string) => ({
    address: '127.0.0.1',
    port: server.port,
    pinnedSha256: sha256,
  })
  const signIn = () => ({
    username: server.username,
    password: server.password,
  })

  it('a scan reads the host key and sends no user name or secret', async () => {
    const scan = await scanSshHostKey('127.0.0.1', server.port)
    expect(scan).toEqual({
      kind: 'presented',
      hostKey: {
        keyType: 'ssh-ed25519',
        sha256: expect.stringMatching(/^SHA256:[A-Za-z0-9+/]{43}$/),
      },
    })
    expect(server.authAttempts()).toBe(0)
  })

  it('a scan of a closed port is unreachable, not a key', async () => {
    const closed = await startSshFixture([{ path: '/' }])
    const port = closed.port
    await closed.close()
    const scan = await scanSshHostKey('127.0.0.1', port, 2000)
    expect(scan.kind).toBe('refused')
  })

  it('a changed host key is a hard stop: nothing is sent, the presented key is named', async () => {
    const before = server.authAttempts()
    const result = await sftpList(target(OTHER_KEY), signIn(), '/share')
    expect(result).toEqual({
      kind: 'refused',
      reason: 'host-key-changed',
      presented: { keyType: 'ssh-ed25519', sha256: pinnedSha256 },
    })
    // The sign-in never left: the server saw no authentication attempt at all.
    expect(server.authAttempts()).toBe(before)
  })

  it('lists a folder through the pinned key', async () => {
    const result = await sftpList(target(pinnedSha256), signIn(), '/share')
    if (result.kind !== 'listed') throw new Error(`expected a listing, got ${result.reason}`)
    expect(result.entries.toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
      {
        name: 'configs',
        kind: 'folder',
        size: 0,
        modifiedAt: 1_700_000_000_000,
        // The mode bits the server reported, spelled; unknown stays null (the unit spec covers that).
        permissions: 'rw-r--r--',
      },
      {
        name: 'dump.bin',
        kind: 'file',
        size: PAYLOAD.length,
        modifiedAt: 1_700_000_000_000,
        // The mode bits the server reported, spelled; unknown stays null (the unit spec covers that).
        permissions: 'rw-r--r--',
      },
      {
        name: 'notes.txt',
        kind: 'file',
        size: 14,
        modifiedAt: 1_700_000_000_000,
        // The mode bits the server reported, spelled; unknown stays null (the unit spec covers that).
        permissions: 'rw-r--r--',
      },
    ])
  })

  it('a wrong secret is sign-in-failed, a missing folder is not-found', async () => {
    const bad = await sftpList(
      target(pinnedSha256),
      { username: server.username, password: 'not-the-fixture-secret' },
      '/share',
    )
    expect(bad).toMatchObject({ kind: 'refused', reason: 'sign-in-failed' })
    const missing = await sftpList(target(pinnedSha256), signIn(), '/nowhere')
    expect(missing).toMatchObject({ kind: 'refused', reason: 'not-found' })
  })

  it('stats a file before offering it and refuses a folder', async () => {
    expect(await sftpStatFile(target(pinnedSha256), signIn(), '/share/dump.bin')).toEqual({
      kind: 'file',
      name: 'dump.bin',
      size: PAYLOAD.length,
    })
    expect(await sftpStatFile(target(pinnedSha256), signIn(), '/share/configs')).toMatchObject({
      kind: 'refused',
      reason: 'not-a-file',
    })
  })

  it('reads a file byte for byte', async () => {
    const open = await sftpOpenRead(target(pinnedSha256), signIn(), '/share/dump.bin')
    if (open.kind !== 'stream') throw new Error(`expected a stream, got ${open.reason}`)
    try {
      expect((await drain(open.stream)).equals(PAYLOAD)).toBe(true)
    } finally {
      open.close()
    }
  })

  /** A peer-bytes stand-in that keeps the offered handler so the spec can take the body over real HTTP. */
  function capturingPeerBytes(): {
    peerBytes: AddonPeerBytes
    taken: PeerBytesHandler[]
  } {
    const taken: PeerBytesHandler[] = []
    const peerBytes: AddonPeerBytes = {
      hostNodeId: 'hub',
      outstanding: 0,
      offer: async (options) => {
        taken.push(options.handler)
        return {
          kind: 'ticket',
          ticket: {
            url: 'http://127.0.0.1:1/ticket',
            hostNodeId: 'hub',
            expiresAtMs: 1,
            declaredBytes: options.declaredBytes ?? null,
          },
        }
      },
      offerBuffer: async () => ({
        kind: 'refused',
        code: 'listener-failed',
        detail: 'unused',
      }),
      offerFile: async () => ({
        kind: 'refused',
        code: 'listener-failed',
        detail: 'unused',
      }),
      open: async () => ({
        kind: 'refused',
        code: 'unreachable',
        detail: 'unused',
      }),
    }
    return { peerBytes, taken }
  }

  it('offers a file as a ticket whose body is the file, and opens no stream until it is taken', async () => {
    const { peerBytes, taken } = capturingPeerBytes()
    const provider = createReachProvider({ logger: silentLogger(), peerBytes })
    const offer = await provider.sftpOfferFile({
      target: target(pinnedSha256),
      signIn: signIn(),
      path: '/share/dump.bin',
    })
    expect(offer).toMatchObject({
      kind: 'offered',
      name: 'dump.bin',
      size: PAYLOAD.length,
      ticket: { declaredBytes: PAYLOAD.length },
    })
    const handler = taken[0]
    if (handler === undefined) throw new Error('nothing was offered')

    const http = createServer((req, res) => void handler(req, res))
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    try {
      const address: AddressInfo | string | null = http.address()
      if (address === null || typeof address === 'string') throw new Error('no port')
      const response = await fetch(`http://127.0.0.1:${address.port}/`)
      expect(response.status).toBe(200)
      expect(Buffer.from(await response.arrayBuffer()).equals(PAYLOAD)).toBe(true)
    } finally {
      await new Promise<void>((resolve) => http.close(() => resolve()))
    }
  })

  it('refuses to offer a folder, a changed key, or without a byte transport — and offers nothing', async () => {
    const { peerBytes, taken } = capturingPeerBytes()
    const provider = createReachProvider({ logger: silentLogger(), peerBytes })
    expect(
      await provider.sftpOfferFile({
        target: target(pinnedSha256),
        signIn: signIn(),
        path: '/share',
      }),
    ).toMatchObject({ kind: 'refused', reason: 'not-a-file' })
    expect(
      await provider.sftpOfferFile({
        target: target(OTHER_KEY),
        signIn: signIn(),
        path: '/share/dump.bin',
      }),
    ).toMatchObject({ kind: 'refused', reason: 'host-key-changed' })
    expect(taken).toEqual([])
    const bare = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
    })
    expect(
      await bare.sftpOfferFile({
        target: target(pinnedSha256),
        signIn: signIn(),
        path: '/share/dump.bin',
      }),
    ).toMatchObject({ kind: 'refused', reason: 'failed' })
  })

  it('probes an open and a closed port from this node', async () => {
    const provider = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
    })
    const closed = await startSshFixture([{ path: '/' }])
    const closedPort = closed.port
    await closed.close()
    const { results } = await provider.probePorts({
      address: '127.0.0.1',
      ports: [server.port, closedPort],
      timeoutMs: 1500,
    })
    expect(results).toEqual([
      { port: server.port, open: true, latencyMs: expect.any(Number) },
      { port: closedPort, open: false, latencyMs: null },
    ])
  })
})
