import { randomBytes } from 'node:crypto'
import {
  type ClientRequest,
  createServer,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import type {
  AddonDataPlane,
  AddonPeerBytes,
  PeerBytesOfferRefusalCode,
  AddonDataPlaneServeOptions,
  DataPlaneHandler,
  CapCaller,
  IScopedLogger,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDownloadHandler } from '../hub/download-plane.js'
import { createUploadHandler, serveFilePlanes } from '../hub/files-data-plane.js'
import { CALLER_IS_ADMIN_HEADER, CALLER_USER_ID_HEADER } from '@dominevo/types'
import type { FileReadOffer, FilesService, NetFilesUploadResult } from '../hub/files-provider.js'
import { ALICE, BOB } from './callers.js'
import { silentLogger } from './hub-fixture.js'
import { type MemoryShare, memoryShare } from './memory-share-backend.js'
import { type NodeStreamsPair, nodeStreamsPair } from './node-streams-fixture.js'
import { offerUploadStream } from '../reach/file-stream-offers.js'
import { offerRead } from '../reach/read-offers.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'

const PAYLOAD = randomBytes(350_000)

/** A moment a spec waits for: `promise` settles when `resolve` is called. */
function signalled(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** A files service whose reach side is the loopback peer-bytes: real HTTP, real backpressure. */
function fakeFiles(bytes: LoopbackPeerBytes, reachNodeId: string) {
  const seen: string[] = []
  /** Whose records each call was scoped to: the data plane hands the caller's id, never the client's. */
  const owners: string[] = []
  const stored = new Map<string, Buffer>()
  /** How each pull of an upload body ended on the reach side: bytes seen, and the error if cut. */
  const pulls: { bytes: number; error: string | null }[] = []
  let offerAnswer: Extract<FileReadOffer, { kind: 'refused' }> | null = null
  let uploadAnswer: NetFilesUploadResult | null = null
  const unused = async () => {
    throw new Error('unused')
  }
  const files: FilesService = {
    startTransfer: unused,
    listTransfers: unused,
    resolveConflict: unused,
    cancelTransfer: unused,
    retryFailed: unused,
    dismissTransfer: unused,
    offerFile: unused,
    info: unused,
    saveFromTicket: unused,
    offerSaveStream: unused,
    offerUploadStream: unused,
    listBrowsable: unused,
    listProtocols: unused,
    list: unused,
    rename: unused,
    remove: unused,
    mkdir: unused,
    checkFile: async ({ owner, path }) => {
      owners.push(owner)
      seen.push(`check:${path}`)
      return offerAnswer ?? { kind: 'file' }
    },
    reachNodeOf: async (owner, hostId) =>
      hostId === 'h1' && owner === ALICE.userId ? reachNodeId : null,
    offerRead: async ({ owner, path }) => {
      owners.push(owner)
      seen.push(`offer:${path}`)
      if (offerAnswer !== null) return offerAnswer
      const offer = await bytes.peerBytes.offer({
        label: 'spec file',
        declaredBytes: PAYLOAD.length,
        handler: (_req, res) => {
          res.writeHead(200)
          res.write(PAYLOAD)
          res.end()
        },
      })
      if (offer.kind !== 'ticket') throw new Error('no ticket')
      return {
        kind: 'offered',
        name: 'résumé "final".bin',
        size: PAYLOAD.length,
        modifiedAt: null,
        ranges: true,
        part: null,
        reachNodeId,
        source: { transport: 'ticket', ticket: offer.ticket },
      }
    },
    upload: async ({ owner, path, ticket, replace }) => {
      owners.push(owner)
      seen.push(replace === true ? `upload-replace:${path}` : `upload:${path}`)
      if (uploadAnswer !== null) return uploadAnswer
      const opened = await bytes.peerBytes.open(ticket)
      if (opened.kind !== 'body') throw new Error('source refused')
      const chunks: Buffer[] = []
      try {
        for await (const chunk of opened.body.stream) chunks.push(Buffer.from(chunk))
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        pulls.push({ bytes: Buffer.concat(chunks).length, error })
        return { kind: 'refused', reason: 'failed', detail: error }
      }
      pulls.push({ bytes: Buffer.concat(chunks).length, error: null })
      stored.set(path, Buffer.concat(chunks))
      return { kind: 'written', bytes: Buffer.concat(chunks).length }
    },
  }
  return {
    files,
    seen,
    owners,
    stored,
    pulls,
    refuseOffer: (answer: Extract<FileReadOffer, { kind: 'refused' }>) => {
      offerAnswer = answer
    },
    refuseUpload: (answer: NetFilesUploadResult) => {
      uploadAnswer = answer
    },
  }
}

/** What the hub's gate writes after it verified the session; `null` is a request that carries nothing. */
async function serve(
  handler: DataPlaneHandler,
  principal: CapCaller | null = ALICE,
): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    if (principal !== null) {
      req.headers[CALLER_USER_ID_HEADER] = principal.userId
      req.headers[CALLER_IS_ADMIN_HEADER] = principal.isAdmin ? '1' : '0'
    }
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return { url: `http://127.0.0.1:${address.port}`, server }
}

describe('net-files browser byte path', () => {
  let bytes: LoopbackPeerBytes
  const servers: Server[] = []
  beforeEach(async () => {
    bytes = await loopbackPeerBytes()
  })
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()))
    await bytes.close()
  })
  const mount = async (
    kind: 'download' | 'upload',
    reachNodeId = 'hub',
    uploadIdleMs?: number,
    principal: CapCaller | null = ALICE,
    offerRefusal: PeerBytesOfferRefusalCode | null = null,
  ) => {
    const fake = fakeFiles(bytes, reachNodeId)
    const warnings: { message: string; meta: unknown }[] = []
    const logger: IScopedLogger = {
      ...silentLogger(),
      warn: (message, context) => {
        warnings.push({ message, meta: context?.meta })
      },
    }
    const peerBytes: AddonPeerBytes =
      offerRefusal === null
        ? bytes.peerBytes
        : {
            ...bytes.peerBytes,
            offer: async () => ({ kind: 'refused', code: offerRefusal, detail: 'spec' }),
          }
    const deps = {
      files: fake.files,
      peerBytes,
      ownNodeId: 'hub',
      logger,
      ...(uploadIdleMs === undefined ? {} : { uploadIdleMs }),
    }
    const handler = kind === 'download' ? createDownloadHandler(deps) : createUploadHandler(deps)
    const exchanges: { readonly req: IncomingMessage; readonly res: ServerResponse }[] = []
    const { url, server } = await serve((req, res) => {
      exchanges.push({ req, res })
      return handler(req, res)
    }, principal)
    servers.push(server)
    return { url, fake, warnings, exchanges }
  }

  it('a download is the file, as an attachment whose name survives any character', async () => {
    const { url } = await mount('download')
    const response = await fetch(`${url}/h1/s1?path=docs%2Ffile.bin`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe(String(PAYLOAD.length))
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="r_sum_ _final_.bin"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22.bin`,
    )
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await response.arrayBuffer()).equals(PAYLOAD)).toBe(true)
  })

  it('a browser gone while the file is still being opened gives the body up', async () => {
    const cancelled: string[] = []
    let gone: Promise<unknown> = Promise.resolve()
    const reached = signalled()
    const handler = createDownloadHandler({
      files: fakeFiles(bytes, 'hub').files,
      peerBytes: {
        ...bytes.peerBytes,
        open: async (ticket) => {
          reached.resolve()
          await gone
          const opened = await bytes.peerBytes.open(ticket)
          if (opened.kind !== 'body') return opened
          const { body } = opened
          return {
            kind: 'body',
            body: {
              ...body,
              cancel: (reason: string) => {
                cancelled.push(reason)
                body.cancel(reason)
              },
            },
          }
        },
      },
      ownNodeId: 'hub',
      logger: silentLogger(),
    })
    const { url, server } = await serve((req, res) => {
      gone = new Promise((resolve) => res.once('close', resolve))
      return handler(req, res)
    })
    servers.push(server)
    const controller = new AbortController()
    const asked = fetch(`${url}/h1/s1?path=a`, { signal: controller.signal }).catch(() => null)
    await reached.promise
    controller.abort()
    await asked
    await vi.waitFor(() => expect(cancelled).toHaveLength(1))
  })

  it('a refused download names its reason and opens nothing', async () => {
    const { url, fake } = await mount('download')
    fake.refuseOffer({ kind: 'refused', reason: 'host-key-unknown' })
    const response = await fetch(`${url}/h1/s1?path=a`)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      reason: 'host-key-unknown',
      detail: 'host-key-unknown',
    })
    expect(bytes.opened()).toBe(0)
  })

  it('an upload hands the request body to the reach side, byte for byte', async () => {
    const { url, fake } = await mount('upload')
    const response = await fetch(`${url}/h1/s1?path=in%2Fnew.bin`, {
      method: 'PUT',
      body: PAYLOAD,
    })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      kind: 'written',
      bytes: PAYLOAD.length,
    })
    expect(fake.stored.get('in/new.bin')?.equals(PAYLOAD)).toBe(true)
  })

  it('an upload replaces a file only when the address says so, and says nothing by default', async () => {
    const { url, fake } = await mount('upload')
    await fetch(`${url}/h1/s1?path=a.bin`, { method: 'PUT', body: PAYLOAD })
    await fetch(`${url}/h1/s1?path=a.bin&replace=1`, { method: 'PUT', body: PAYLOAD })
    await fetch(`${url}/h1/s1?path=a.bin&replace=yes`, { method: 'PUT', body: PAYLOAD })
    expect(fake.seen).toEqual(['upload:a.bin', 'upload-replace:a.bin', 'upload:a.bin'])
  })

  it('a refused upload answers its reason and never pulls the body', async () => {
    const { url, fake } = await mount('upload')
    fake.refuseUpload({ kind: 'refused', reason: 'exists', detail: 'taken' })
    const response = await fetch(`${url}/h1/s1?path=a.txt`, {
      method: 'PUT',
      body: PAYLOAD,
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'exists' })
    expect(bytes.opened()).toBe(0)
  })

  /** A PUT that declares 1 MB, sends the first 200 kB and then waits for the spec. */
  const partialPut = async (url: string): Promise<ClientRequest> => {
    const target = new URL(`${url}/h1/s1?path=in%2Fcut.bin`)
    const put = request({
      host: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: 'PUT',
      headers: { 'content-length': 1_000_000 },
    })
    put.on('error', () => undefined)
    await new Promise<void>((resolve) => put.write(PAYLOAD.subarray(0, 200_000), () => resolve()))
    return put
  }
  const until = async (met: () => boolean): Promise<void> => {
    const deadline = Date.now() + 5_000
    while (!met()) {
      if (Date.now() > deadline) throw new Error('condition never met')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  it('a browser that goes away mid-upload ends the reach side at once, and the abort is logged', async () => {
    const { url, fake, warnings } = await mount('upload')
    const put = await partialPut(url)
    await until(() => bytes.opened() === 1)
    put.destroy()
    await until(() => fake.pulls.length === 1)
    expect(fake.pulls[0]?.error).not.toBeNull()
    expect(fake.stored.size).toBe(0)
    expect(warnings).toEqual([
      {
        message: 'net-files: upload torn down',
        meta: expect.objectContaining({
          hostId: 'h1',
          shareId: 's1',
          path: 'in/cut.bin',
          cause: 'browser-aborted',
          declaredBytes: 1_000_000,
        }),
      },
    ])
  })

  it('an upload refused for want of an offer is not reported as torn down when its connection then closes', async () => {
    const { url, warnings, exchanges } = await mount(
      'upload',
      'hub',
      undefined,
      ALICE,
      'offer-exhausted',
    )
    const put = await partialPut(url)
    await until(() => exchanges[0]?.res.writableEnded === true)
    const exchange = exchanges[0]
    if (exchange === undefined) throw new Error('no request reached the handler')
    expect(exchange.res.statusCode).toBe(503)
    // The upload is answered and its body is not over. A connection that closes before the
    // answer has left is told to the request as an aborted one: the server destroys it, which
    // no client can time from outside, so the spec does it. Nothing was torn down.
    const closed = new Promise<void>((resolve) => exchange.req.once('close', () => resolve()))
    exchange.req.destroy()
    await closed
    expect(exchange.req.complete).toBe(false)
    expect(warnings).toEqual([
      { message: 'net-files: upload offer refused', meta: { code: 'offer-exhausted' } },
    ])
    put.destroy()
  })

  it('an upload that moves no byte for the idle window is torn down and logged', async () => {
    const { url, fake, warnings } = await mount('upload', 'hub', 150)
    const put = await partialPut(url)
    const closed = new Promise<void>((resolve) => put.once('close', () => resolve()))
    await until(() => fake.pulls.length === 1)
    expect(fake.pulls[0]).toMatchObject({ bytes: 200_000 })
    expect(fake.pulls[0]?.error).not.toBeNull()
    expect(warnings).toEqual([
      {
        message: 'net-files: upload torn down',
        meta: expect.objectContaining({
          shareId: 's1',
          cause: 'idle-timeout',
          receivedBytes: 200_000,
          idleMs: 150,
        }),
      },
    ])
    // The hub cut the browser too: nothing keeps the request open.
    await closed
  })

  it('a download check answers whether the file would download and mints no offer, however often it is asked', async () => {
    const { url, fake } = await mount('download')
    for (let i = 0; i < 70; i += 1) {
      const ok = await fetch(`${url}/h1/s1?path=a.bin&check=1`)
      expect(ok.status).toBe(204)
    }
    expect(bytes.offered()).toBe(0)
    expect(bytes.opened()).toBe(0)
    expect(fake.seen.filter((call) => call.startsWith('offer:'))).toEqual([])
    fake.refuseOffer({ kind: 'refused', reason: 'not-found', detail: 'gone' })
    const refused = await fetch(`${url}/h1/s1?path=a.bin&check=1`)
    expect(refused.status).toBe(404)
    expect(await refused.json()).toEqual({ reason: 'not-found' })
  })

  it('registers every plane behind a session plus the feature that opens the tool', async () => {
    const served: AddonDataPlaneServeOptions[] = []
    const dataPlane: AddonDataPlane = {
      serve: async (options) => {
        served.push(options)
        return {
          baseUrl: 'http://127.0.0.1:0',
          prefix: options.prefix,
          dispose: async () => {},
        }
      },
      proxy: async () => {
        throw new Error('unused')
      },
    }
    const fake = fakeFiles(bytes, 'hub')
    await serveFilePlanes(dataPlane, {
      files: fake.files,
      peerBytes: bytes.peerBytes,
      ownNodeId: 'hub',
      logger: silentLogger(),
    })
    const gates = served.map(({ prefix, access, feature }) => ({
      prefix,
      access,
      feature,
    }))
    expect(gates).toEqual([
      { prefix: 'download', access: 'authenticated', feature: 'net-tools.use' },
      { prefix: 'upload', access: 'authenticated', feature: 'net-tools.use' },
      { prefix: 'edit', access: 'authenticated', feature: 'net-tools.use' },
    ])
  })

  it('a request the hub stamped with no caller is refused before anything is read, named', async () => {
    for (const kind of ['download', 'upload'] as const) {
      const { url, fake, warnings } = await mount(kind, 'hub', undefined, null)
      const response =
        kind === 'download'
          ? await fetch(`${url}/h1/s1?path=a.txt`)
          : await fetch(`${url}/h1/s1?path=a.txt`, {
              method: 'PUT',
              body: PAYLOAD,
            })
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ reason: 'no-caller' })
      expect(fake.seen).toEqual([])
      expect(bytes.opened()).toBe(0)
      expect(warnings.map((w) => w.message)).toEqual(['net-files: byte path refused, no caller'])
    }
  })

  it('serves a file under the caller who asked: another person gets the host as unknown, never its bytes', async () => {
    const { url, fake } = await mount('download', 'hub', undefined, ALICE)
    const own = await fetch(`${url}/h1/s1?path=a.txt&check=1`)
    expect(fake.owners).toEqual([ALICE.userId])
    expect(own.status).toBe(204)
    const stranger = await mount('download', 'hub', undefined, BOB)
    stranger.fake.refuseOffer({
      kind: 'refused',
      reason: 'unknown-host',
      detail: 'no such host',
    })
    const refused = await fetch(`${stranger.url}/h1/s1?path=a.txt`)
    expect(refused.status).toBe(404)
    expect(stranger.fake.owners).toEqual([BOB.userId])
  })

  it('refuses a request that names no file or uses the wrong method', async () => {
    const { url, fake } = await mount('download')
    expect((await fetch(`${url}/h1/s1`)).status).toBe(400)
    expect((await fetch(`${url}/h1?path=a`)).status).toBe(400)
    expect((await fetch(`${url}/h1/s1?path=a`, { method: 'POST' })).status).toBe(405)
    expect(fake.seen).toEqual([])
  })
})

const BIG = randomBytes(2_000_000)
/** Larger than every socket buffer on the path, so a node that ignored the reader would have read it all. */
const HUGE = randomBytes(48_000_000)

/** What the hub's files service does for a host another node reaches: the NODE's routine, over an in-memory stream. */
function remoteFiles(share: MemoryShare, pair: NodeStreamsPair, logger: IScopedLogger) {
  const calls: string[] = []
  const unused = async () => {
    throw new Error('unused')
  }
  const dial = {
    protocol: 'sftp' as const,
    target: { address: 'box', port: 22, pinnedSha256: 'x' },
    signIn: { username: 'u', password: 'secret-not-for-logs' },
  }
  const nodeDeps = { logger, nodeId: 'node-02', nodeStreams: pair.node, backend: share.backend }
  const files: FilesService = {
    startTransfer: unused,
    listTransfers: unused,
    resolveConflict: unused,
    cancelTransfer: unused,
    retryFailed: unused,
    dismissTransfer: unused,
    listBrowsable: unused,
    listProtocols: unused,
    list: unused,
    rename: unused,
    remove: unused,
    mkdir: unused,
    offerFile: unused,
    info: unused,
    saveFromTicket: unused,
    offerSaveStream: unused,
    upload: unused,
    checkFile: async ({ path }) => {
      const stat = await share.backend.stat(dial, path)
      return stat.kind === 'file' ? { kind: 'file' } : stat
    },
    reachNodeOf: async (owner, hostId) =>
      hostId === 'h1' && owner === ALICE.userId ? 'node-02' : null,
    offerRead: async ({ owner: _owner, shareId: _shareId, ...input }) => {
      calls.push(`offer-download:${input.path}`)
      const r = await offerRead({ ...nodeDeps, peerBytes: undefined }, { ...input, conn: dial })
      return r.kind === 'offered' ? { ...r, reachNodeId: 'node-02' } : r
    },
    offerUploadStream: async ({ hostId, path, replace }) => {
      calls.push(`offer-upload:${path}`)
      const r = await offerUploadStream(nodeDeps, {
        hostId,
        path,
        connection: dial,
        mode: replace === true ? 'replace' : 'create',
      })
      return r.kind === 'refused' ? r : { ...r, reachNodeId: 'node-02' }
    },
  }
  return { files, calls }
}

describe('net-files browser byte path, a host reached from another node', () => {
  const servers: Server[] = []
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()))
  })
  const mount = async (
    kind: 'download' | 'upload',
    share: MemoryShare,
    uploadIdleMs?: number,
    withStreams = true,
  ) => {
    const pair = nodeStreamsPair('node-02')
    const warnings: { message: string; meta: unknown; tags: unknown }[] = []
    const logger: IScopedLogger = {
      ...silentLogger(),
      warn: (message, context) => {
        warnings.push({ message, meta: context?.meta, tags: context?.tags })
      },
    }
    const { files, calls } = remoteFiles(share, pair, logger)
    const deps = {
      files,
      peerBytes: undefined,
      nodeStreams: withStreams ? pair.hub : undefined,
      ownNodeId: 'hub',
      logger,
      ...(uploadIdleMs === undefined ? {} : { uploadIdleMs }),
    }
    const { url, server } = await serve(
      kind === 'download' ? createDownloadHandler(deps) : createUploadHandler(deps),
    )
    servers.push(server)
    return { url, pair, calls, warnings }
  }
  const until = async (met: () => boolean): Promise<void> => {
    const deadline = Date.now() + 5_000
    while (!met()) {
      if (Date.now() > deadline) throw new Error('condition never met')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  it('a download is the file byte for byte to a reader that is slow, and the node is held to its pace', async () => {
    const share = memoryShare({ '/docs/file.bin': HUGE })
    const { url } = await mount('download', share)
    const response = await fetch(`${url}/h1/s1?path=%2Fdocs%2Ffile.bin`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe(String(HUGE.length))
    const reader = response.body?.getReader()
    if (reader === undefined) throw new Error('no body')
    const chunks: Buffer[] = []
    const first = await reader.read()
    if (first.value !== undefined) chunks.push(Buffer.from(first.value))
    // The reader stalls: the node must not have read the whole file ahead of it.
    await new Promise((r) => setTimeout(r, 200))
    expect(share.produced.total).toBeLessThan(HUGE.length / 2)
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      chunks.push(Buffer.from(next.value))
    }
    expect(Buffer.concat(chunks).equals(HUGE)).toBe(true)
    await until(() => share.reads.closed === 1)
  })

  it('an unreadable path is refused before any stream is minted', async () => {
    const share = memoryShare()
    const { url, pair, calls } = await mount('download', share)
    const response = await fetch(`${url}/h1/s1?path=%2Fnope.bin`)
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ reason: 'not-found' })
    expect(calls).toEqual(['offer-download:/nope.bin'])
    expect(pair.pending()).toBe(0)
    expect(pair.opened()).toBe(0)
    expect(share.reads.opened).toBe(0)
  })

  it('a browser that aborts the download ends the node side', async () => {
    // HUGE, not BIG: the file must outsize every socket and body buffer on the path (Linux loopback
    // buffers swallow 2 MB), or the read finishes before the abort and is never "cut".
    const share = memoryShare({ '/big.bin': HUGE })
    const { url, pair } = await mount('download', share)
    const controller = new AbortController()
    const response = await fetch(`${url}/h1/s1?path=%2Fbig.bin`, { signal: controller.signal })
    const reader = response.body?.getReader()
    await reader?.read()
    controller.abort()
    await until(() => share.reads.closed === 1 && share.reads.cut === 1)
    expect(share.produced.total).toBeLessThan(HUGE.length)
    await until(() => pair.endings.length === 1)
  })

  it('a browser gone while the node stream is still being opened ends the node side', async () => {
    const share = memoryShare({ '/big.bin': HUGE })
    const pair = nodeStreamsPair('node-02')
    const { files } = remoteFiles(share, pair, silentLogger())
    let gone: Promise<unknown> = Promise.resolve()
    const reached = signalled()
    const handler = createDownloadHandler({
      files,
      peerBytes: undefined,
      nodeStreams: {
        ...pair.hub,
        open: async (offer) => {
          reached.resolve()
          await gone
          return pair.hub.open(offer)
        },
      },
      ownNodeId: 'hub',
      logger: silentLogger(),
    })
    const { url, server } = await serve((req, res) => {
      gone = new Promise((resolve) => res.once('close', resolve))
      return handler(req, res)
    })
    servers.push(server)
    const controller = new AbortController()
    const asked = fetch(`${url}/h1/s1?path=%2Fbig.bin`, { signal: controller.signal }).catch(
      () => null,
    )
    await reached.promise
    controller.abort()
    await asked
    await until(() => pair.endings.length === 1)
  })

  it('an upload hands the request body to the node, byte for byte, and answers the written count', async () => {
    const share = memoryShare()
    const { url, pair } = await mount('upload', share)
    const response = await fetch(`${url}/h1/s1?path=%2Fin%2Fnew.bin`, { method: 'PUT', body: BIG })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ kind: 'written', bytes: BIG.length })
    expect(share.files.get('/in/new.bin')?.equals(BIG)).toBe(true)
    expect(share.writes.closed).toBe(1)
    expect(pair.opened()).toBe(1)
  })

  it('an upload to a path that exists is refused with the node untouched and no stream minted', async () => {
    const share = memoryShare({ '/a.txt': Buffer.from('mine') })
    const { url, pair } = await mount('upload', share)
    const response = await fetch(`${url}/h1/s1?path=%2Fa.txt`, { method: 'PUT', body: BIG })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'exists' })
    expect(share.files.get('/a.txt')?.toString()).toBe('mine')
    expect(pair.opened()).toBe(0)
  })

  it('an upload that says to replace swaps the file that is there, whole', async () => {
    const share = memoryShare({ '/a.txt': Buffer.from('mine') })
    const { url } = await mount('upload', share)
    const response = await fetch(`${url}/h1/s1?path=%2Fa.txt&replace=1`, {
      method: 'PUT',
      body: BIG,
    })
    expect(response.status).toBe(201)
    expect(share.files.get('/a.txt')?.equals(BIG)).toBe(true)
  })

  it('a browser that goes away mid-upload ends the node side, which discards the partial file, and logs it', async () => {
    const share = memoryShare()
    const { url, pair, warnings } = await mount('upload', share)
    const target = new URL(`${url}/h1/s1?path=%2Fcut.bin`)
    const put = request({
      host: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: 'PUT',
      headers: { 'content-length': 1_000_000 },
    })
    put.on('error', () => undefined)
    await new Promise<void>((resolve) => put.write(BIG.subarray(0, 200_000), () => resolve()))
    await until(() => pair.opened() === 1)
    put.destroy()
    await until(() => share.writes.discarded === 1)
    expect(share.files.has('/cut.bin')).toBe(false)
    expect(share.writes.closed).toBe(1)
    expect(warnings.find((w) => w.message === 'net-files: remote upload torn down')).toMatchObject({
      tags: { hostId: 'h1', nodeId: 'node-02' },
      meta: expect.objectContaining({ cause: 'browser-aborted' }),
    })
  })

  it('an upload that moves no byte for the idle window is torn down', async () => {
    const share = memoryShare()
    const { url, pair } = await mount('upload', share, 150)
    const target = new URL(`${url}/h1/s1?path=%2Fidle.bin`)
    const put = request({
      host: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: 'PUT',
      headers: { 'content-length': 1_000_000 },
    })
    put.on('error', () => undefined)
    await new Promise<void>((resolve) => put.write(BIG.subarray(0, 100_000), () => resolve()))
    await until(() => pair.opened() === 1)
    await until(() => share.writes.discarded === 1)
    expect(share.files.has('/idle.bin')).toBe(false)
  })

  it('a hub without the node-streams facility refuses by name', async () => {
    const share = memoryShare({ '/a.bin': Buffer.from('x') })
    const { url, calls } = await mount('download', share, undefined, false)
    const response = await fetch(`${url}/h1/s1?path=%2Fa.bin`)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ reason: 'no-node-streams' })
    expect(calls).toEqual([])
  })

  it('a download check still mints nothing for a host on another node', async () => {
    const share = memoryShare({ '/a.bin': Buffer.from('x') })
    const { url, pair, calls } = await mount('download', share)
    const response = await fetch(`${url}/h1/s1?path=%2Fa.bin&check=1`)
    expect(response.status).toBe(204)
    const missing = await fetch(`${url}/h1/s1?path=%2Fnone.bin&check=1`)
    expect(missing.status).toBe(404)
    expect(pair.pending()).toBe(0)
    expect(calls).toEqual([])
  })
})
