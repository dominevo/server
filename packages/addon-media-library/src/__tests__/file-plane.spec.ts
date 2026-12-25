import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFilePlaneHandler, parseRange } from '../file-plane.js'
import { resolveServable } from '../servable.js'
import { type RecordingLogger, recordingLogger } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const BODY = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))

interface Rig {
  readonly base: string
  readonly dir: string
  readonly logger: RecordingLogger
  readonly catalogue: Map<string, string>
  readonly server: Server
}

async function startRig(stallMs?: number): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'dominevo-file-plane-'))
  const root = join(dir, 'library')
  mkdirSync(root)
  writeFileSync(join(root, 'movie.mkv'), BODY)
  const catalogue = new Map<string, string>([[MOVIE, join(root, 'movie.mkv')]])
  const logger = recordingLogger()
  const handler = createFilePlaneHandler({
    lookup: async (id) => catalogue.get(id) ?? null,
    becameHidden: async () => false,
    roots: async () => [root],
    logger,
    ...(stallMs === undefined ? {} : { stallMs }),
  })
  const server = createServer((req, res) => {
    void handler(req, res, 'ann')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return { base: `http://127.0.0.1:${port}`, dir, logger, catalogue, server }
}

describe('file plane: HTTP Range', () => {
  let rig: Rig
  beforeEach(async () => {
    rig = await startRig()
  })
  afterEach(async () => {
    rig.server.closeAllConnections()
    await new Promise<void>((done) => rig.server.close(() => done()))
    rmSync(rig.dir, { recursive: true, force: true })
  })

  it('answers 206 with exactly the requested bytes of a mid-file range', async () => {
    const response = await fetch(`${rig.base}/${MOVIE}`, {
      headers: { Range: 'bytes=100-199' },
    })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(Buffer.from(await response.arrayBuffer()).equals(BODY.subarray(100, 200))).toBe(true)
  })

  it('serves an open-ended and a suffix range', async () => {
    const open = await fetch(`${rig.base}/${MOVIE}`, {
      headers: { Range: 'bytes=990-' },
    })
    expect(open.status).toBe(206)
    expect(Buffer.from(await open.arrayBuffer()).equals(BODY.subarray(990))).toBe(true)
    const suffix = await fetch(`${rig.base}/${MOVIE}`, {
      headers: { Range: 'bytes=-10' },
    })
    expect(Buffer.from(await suffix.arrayBuffer()).equals(BODY.subarray(990))).toBe(true)
  })

  it('answers 416 with the size for a range past the end', async () => {
    const response = await fetch(`${rig.base}/${MOVIE}`, {
      headers: { Range: 'bytes=1000-1100' },
    })
    expect(response.status).toBe(416)
    expect(response.headers.get('content-range')).toBe('bytes */1000')
  })

  it('serves the whole file as 200 without a Range header, and HEAD without a body', async () => {
    const whole = await fetch(`${rig.base}/${MOVIE}`)
    expect(whole.status).toBe(200)
    expect(Buffer.from(await whole.arrayBuffer()).equals(BODY)).toBe(true)
    const head = await fetch(`${rig.base}/${MOVIE}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('1000')
    expect((await head.arrayBuffer()).byteLength).toBe(0)
  })

  it('refuses a path traversal, an unknown id, a path outside the roots and a symlink out of the library', async () => {
    for (const id of [
      '..%2F..%2Fetc%2Fpasswd',
      '../movie.mkv',
      '%2e%2e%2fmovie',
      'arr-movies:m:7/../x',
      'nope:m:1',
    ]) {
      expect((await fetch(`${rig.base}/${id}`)).status).toBe(404)
    }
    const outside = join(rig.dir, 'secret.mkv')
    writeFileSync(outside, 'secret')
    rig.catalogue.set('arr-movies:m:8', outside)
    expect((await fetch(`${rig.base}/arr-movies:m:8`)).status).toBe(404)
    symlinkSync(outside, join(rig.dir, 'library', 'link.mkv'))
    rig.catalogue.set('arr-movies:m:9', join(rig.dir, 'library', 'link.mkv'))
    expect((await fetch(`${rig.base}/arr-movies:m:9`)).status).toBe(404)
    expect(
      rig.logger.lines.some(
        (line) => line.tags['itemId'] === 'arr-movies:m:8' && line.message.includes('outside'),
      ),
    ).toBe(true)
  })

  it('logs a client that leaves mid-stream', async () => {
    writeFileSync(join(rig.dir, 'library', 'big.mkv'), Buffer.alloc(32 * 1024 * 1024))
    rig.catalogue.set('arr-movies:m:10', join(rig.dir, 'library', 'big.mkv'))
    const controller = new AbortController()
    const response = await fetch(`${rig.base}/arr-movies:m:10`, {
      signal: controller.signal,
    })
    const reader = response.body?.getReader()
    await reader?.read()
    controller.abort()
    await expect
      .poll(() => rig.logger.lines.some((line) => line.message.includes('client-closed')))
      .toBe(true)
  })
})

describe('file plane: a peer that never drains', () => {
  it('is cut and the exit is logged', async () => {
    const rig = await startRig(200)
    try {
      writeFileSync(join(rig.dir, 'library', 'huge.mkv'), Buffer.alloc(96 * 1024 * 1024))
      rig.catalogue.set('arr-movies:m:11', join(rig.dir, 'library', 'huge.mkv'))
      const port = Number(new URL(rig.base).port)
      const socket = connect(port, '127.0.0.1')
      socket.pause()
      socket.write(`GET /arr-movies:m:11 HTTP/1.1\r\nHost: x\r\n\r\n`)
      await expect
        .poll(() => rig.logger.lines.some((line) => line.message.includes('stalled')), {
          timeout: 10_000,
        })
        .toBe(true)
      socket.destroy()
    } finally {
      rig.server.closeAllConnections()
      await new Promise<void>((done) => rig.server.close(() => done()))
      rmSync(rig.dir, { recursive: true, force: true })
    }
  })
})

describe('parseRange', () => {
  it.each([
    [undefined, { kind: 'full' }],
    ['bytes=0-9', { kind: 'range', start: 0, end: 9 }],
    ['bytes=5-', { kind: 'range', start: 5, end: 99 }],
    ['bytes=-20', { kind: 'range', start: 80, end: 99 }],
    ['bytes=90-500', { kind: 'range', start: 90, end: 99 }],
    ['bytes=100-', { kind: 'unsatisfiable' }],
    ['bytes=-0', { kind: 'unsatisfiable' }],
    ['bytes=0-1,5-9', { kind: 'full' }],
    ['items=0-1', { kind: 'full' }],
  ])('%s', (header, expected) => {
    expect(parseRange(header, 100)).toEqual(expected)
  })
})

describe('resolveServable', () => {
  it('requires an absolute real path inside a root', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dominevo-servable-'))
    try {
      writeFileSync(join(dir, 'a.mkv'), 'x')
      expect(await resolveServable(join(dir, 'a.mkv'), [dir])).not.toBeNull()
      expect(await resolveServable(join(dir, '..', 'a.mkv'), [dir])).toBeNull()
      expect(await resolveServable('relative/a.mkv', [dir])).toBeNull()
      expect(await resolveServable(join(dir, 'a.mkv'), [])).toBeNull()
      expect(await resolveServable(join(dir, 'a.mkv'), [`${dir}-sibling`])).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
