import { randomBytes } from 'node:crypto'
import type { IScopedLogger, NodeStreamSession } from '@dominevo/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { offerDownloadStream, offerUploadStream } from '../reach/file-stream-offers.js'
import { createReachProvider } from '../reach/reach-provider.js'
import { scanSshHostKey } from '../reach/ssh-connect.js'
import { silentLogger } from './hub-fixture.js'
import { nodeStreamsPair } from './node-streams-fixture.js'
import { loopbackPeerBytes } from './peer-bytes-fixture.js'
import { type SshFixture, startSshFixture } from './ssh-server-fixture.js'

const PAYLOAD = randomBytes(900_000)

interface Line {
  readonly msg: string
  readonly tags: unknown
  readonly meta: unknown
}

function recordingLogger(): { logger: IScopedLogger; lines: Line[] } {
  const lines: Line[] = []
  const rec =
    () =>
    (msg: string, o?: { tags?: unknown; meta?: unknown }): void => {
      lines.push({ msg, tags: o?.tags, meta: o?.meta })
    }
  const logger: IScopedLogger = {
    ...silentLogger(),
    info: rec(),
    warn: rec(),
    error: rec(),
  }
  return { logger, lines }
}

describe('file stream offers, over a real SFTP server', () => {
  let server: SshFixture
  let pinnedSha256: string
  beforeAll(async () => {
    server = await startSshFixture([
      { path: '/' },
      { path: '/share' },
      { path: '/share/dump.bin', bytes: PAYLOAD },
      { path: '/share/empty.bin', bytes: Buffer.alloc(0) },
      { path: '/share/swap.bin', bytes: Buffer.from('the original') },
      { path: '/share/keep.bin', bytes: Buffer.from('the original') },
    ])
    const scan = await scanSshHostKey('127.0.0.1', server.port)
    if (scan.kind !== 'presented') throw new Error('scan failed')
    pinnedSha256 = scan.hostKey.sha256
  })
  afterAll(async () => {
    await server.close()
  })

  const input = (path: string, mode?: 'create' | 'replace') => ({
    hostId: 'host-1',
    connection: {
      protocol: 'sftp' as const,
      target: { address: '127.0.0.1', port: server.port, pinnedSha256 },
      signIn: { username: server.username, password: server.password },
    },
    path,
    ...(mode === undefined ? {} : { mode }),
  })
  const setup = () => {
    const pair = nodeStreamsPair('node-02')
    const log = recordingLogger()
    return {
      pair,
      log,
      deps: { logger: log.logger, nodeId: 'node-02', nodeStreams: pair.node },
    }
  }
  const read = async (session: NodeStreamSession, pauseEveryMs = 0): Promise<Buffer> => {
    const chunks: Buffer[] = []
    for await (const chunk of session.stream) {
      chunks.push(Buffer.from(chunk))
      // A throttled reader: the node must wait for it, not buffer the file.
      if (pauseEveryMs > 0) await new Promise((r) => setTimeout(r, pauseEveryMs))
    }
    return Buffer.concat(chunks)
  }

  it('a download is the file, byte for byte, to a reader that is slow', async () => {
    const { pair, deps, log } = setup()
    const offer = await offerDownloadStream(deps, input('/share/dump.bin'))
    if (offer.kind !== 'offer') throw new Error(`refused: ${JSON.stringify(offer)}`)
    expect(offer.size).toBe(PAYLOAD.length)
    expect(offer.name).toBe('dump.bin')
    expect(offer.offer.purpose).toBe('net-files-download')
    const opened = await pair.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    const got = await read(opened.session, 1)
    expect(got.equals(PAYLOAD)).toBe(true)
    // Every line about the host names it and its node, and nothing carries the secret.
    expect(log.lines.length).toBeGreaterThan(0)
    for (const l of log.lines) expect(l.tags).toEqual({ hostId: 'host-1', nodeId: 'node-02' })
    expect(JSON.stringify(log.lines)).not.toContain(server.password)
    expect(JSON.stringify(offer)).not.toContain(server.password)
  })

  it('a path that is not a readable file is refused with no stream minted', async () => {
    const { pair, deps } = setup()
    const missing = await offerDownloadStream(deps, input('/share/nope.bin'))
    expect(missing).toMatchObject({ kind: 'refused', reason: 'not-found' })
    const folder = await offerDownloadStream(deps, input('/share'))
    expect(folder).toMatchObject({ kind: 'refused', reason: 'not-a-file' })
    expect(pair.pending()).toBe(0)
    expect(pair.opened()).toBe(0)
  })

  it('a reader that goes away ends the node side', async () => {
    const { pair, deps, log } = setup()
    const offer = await offerDownloadStream(deps, input('/share/dump.bin'))
    if (offer.kind !== 'offer') throw new Error('refused')
    const opened = await pair.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    await new Promise<void>((resolve) => opened.session.stream.once('data', () => resolve()))
    opened.session.end('closed-local')
    await opened.session.ended
    for (
      let i = 0;
      i < 100 && !log.lines.some((l) => l.msg === 'net-reach: file download finished');
      i++
    )
      await new Promise((r) => setTimeout(r, 20))
    const finished = log.lines.find((l) => l.msg === 'net-reach: file download finished')
    expect(finished?.meta).toMatchObject({ outcome: 'session-closed-local' })
  })

  it('an upload writes what arrives until EOF, byte for byte, and answers the count', async () => {
    const { pair, deps } = setup()
    const offer = await offerUploadStream(deps, input('/share/up.bin'))
    if (offer.kind !== 'offer') throw new Error(`refused: ${JSON.stringify(offer)}`)
    expect(offer.offer.purpose).toBe('net-files-upload')
    const opened = await pair.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    const { stream } = opened.session
    const answer = read(opened.session)
    stream.write(PAYLOAD.subarray(0, 400_000))
    stream.end(PAYLOAD.subarray(400_000))
    expect(JSON.parse((await answer).toString('utf8').split('\n')[0] ?? '')).toEqual({
      kind: 'written',
      bytes: PAYLOAD.length,
    })
    expect(server.bytesAt('/share/up.bin')?.equals(PAYLOAD)).toBe(true)
  })

  it.each([
    'stream',
    'ticket',
  ] as const)('by %s: a replace that leaves the old file aside logs the machine and our part of the name only', async (by) => {
    const { pair, deps, log } = setup()
    server.put({ path: '/share/old.bin', bytes: Buffer.from('old') })
    server.stopNext({ at: 'REMOVE', how: 'deny' })
    const { connection } = input('/share/old.bin')
    if (by === 'stream') {
      const offer = await offerUploadStream(deps, input('/share/old.bin', 'replace'))
      if (offer.kind !== 'offer') throw new Error('refused')
      const opened = await pair.hub.open(offer.offer)
      if (opened.kind !== 'session') throw new Error('not opened')
      const answer = read(opened.session)
      opened.session.stream.end(Buffer.from('new'))
      await answer
    } else {
      const bytes = await loopbackPeerBytes()
      const offer = await bytes.peerBytes.offer({
        label: 'spec',
        handler: (_req, res) => {
          res.writeHead(200)
          res.write(Buffer.from('new'))
          res.end()
        },
      })
      if (offer.kind !== 'ticket') throw new Error('no ticket')
      await createReachProvider({
        logger: log.logger,
        peerBytes: bytes.peerBytes,
      }).shareWriteFromTicket({
        route: { protocol: 'sftp', connection },
        path: '/share/old.bin',
        ticket: offer.ticket,
        mode: 'replace',
      })
      await bytes.close()
    }
    const left = log.lines.filter((l) => l.msg.includes('left a temporary copy behind'))
    expect(left).toHaveLength(1)
    expect(left[0]?.meta).toMatchObject({
      leftover: expect.stringMatching(/^\*\.bak-[0-9a-f]{8}$/),
    })
    expect(JSON.stringify(left)).not.toContain('old.bin')
  })

  it('an upload to a path that exists is refused with no stream minted, and the file is untouched', async () => {
    const { pair, deps } = setup()
    const refused = await offerUploadStream(deps, input('/share/dump.bin'))
    expect(refused).toMatchObject({ kind: 'refused', reason: 'exists' })
    expect(pair.pending()).toBe(0)
    expect(server.bytesAt('/share/dump.bin')?.equals(PAYLOAD)).toBe(true)
  })

  it('an upload cut before EOF leaves no partial file behind', async () => {
    const { pair, deps } = setup()
    const offer = await offerUploadStream(deps, input('/share/cut.bin'))
    if (offer.kind !== 'offer') throw new Error('refused')
    const opened = await pair.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    opened.session.stream.write(PAYLOAD.subarray(0, 50_000))
    await new Promise((r) => setTimeout(r, 100))
    opened.session.end('error')
    await opened.session.ended
    for (let i = 0; i < 100 && server.paths().includes('/share/cut.bin'); i++)
      await new Promise((r) => setTimeout(r, 20))
    expect(server.paths()).not.toContain('/share/cut.bin')
  })

  it('a replace upload overwrites an existing file with the new bytes and leaves no .part', async () => {
    const { pair, deps } = setup()
    const offer = await offerUploadStream(deps, input('/share/swap.bin', 'replace'))
    if (offer.kind !== 'offer') throw new Error(`refused: ${JSON.stringify(offer)}`)
    const opened = await pair.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    const answer = read(opened.session)
    opened.session.stream.end(PAYLOAD)
    expect(JSON.parse((await answer).toString('utf8').split('\n')[0] ?? '')).toEqual({
      kind: 'written',
      bytes: PAYLOAD.length,
    })
    expect(server.bytesAt('/share/swap.bin')?.equals(PAYLOAD)).toBe(true)
    expect(server.paths()).not.toContain('/share/swap.bin.part')
  })

  it('a replace upload cut before EOF leaves the original intact and no .part', async () => {
    const { pair, deps } = setup()
    const offer = await offerUploadStream(deps, input('/share/keep.bin', 'replace'))
    if (offer.kind !== 'offer') throw new Error('refused')
    const opened = await pair.hub.open(offer.offer)
    if (opened.kind !== 'session') throw new Error('not opened')
    opened.session.stream.write(PAYLOAD.subarray(0, 50_000))
    await new Promise((r) => setTimeout(r, 100))
    opened.session.end('error')
    await opened.session.ended
    for (let i = 0; i < 100 && server.paths().includes('/share/keep.bin.part'); i++)
      await new Promise((r) => setTimeout(r, 20))
    expect(server.paths()).not.toContain('/share/keep.bin.part')
    expect(server.bytesAt('/share/keep.bin')?.toString()).toBe('the original')
  })

  it('a node without the node-streams facility refuses by name', async () => {
    const log = recordingLogger()
    const refused = await offerDownloadStream(
      { logger: log.logger, nodeId: 'node-02', nodeStreams: undefined },
      input('/share/dump.bin'),
    )
    expect(refused).toMatchObject({ kind: 'refused', reason: 'failed' })
  })
})
