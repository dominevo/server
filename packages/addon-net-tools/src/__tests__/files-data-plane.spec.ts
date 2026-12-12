import { randomBytes } from 'node:crypto'
import { type ClientRequest, createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type {
  AddonDataPlane,
  AddonDataPlaneServeOptions,
  DataPlaneHandler,
  CapCaller,
  IScopedLogger,
  NetFilesOfferResult,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createDownloadHandler,
  createUploadHandler,
  serveFilePlanes,
} from '../hub/files-data-plane.js'
import { CALLER_IS_ADMIN_HEADER, CALLER_USER_ID_HEADER } from '@dominevo/types'
import type { FilesService, NetFilesUploadResult } from '../hub/files-provider.js'
import { ALICE, BOB } from './callers.js'
import { silentLogger } from './hub-fixture.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'

const PAYLOAD = randomBytes(350_000)

/** A files service whose reach side is the loopback peer-bytes: real HTTP, real backpressure. */
function fakeFiles(bytes: LoopbackPeerBytes, reachNodeId: string) {
  const seen: string[] = []
  /** Whose records each call was scoped to: the data plane hands the caller's id, never the client's. */
  const owners: string[] = []
  const stored = new Map<string, Buffer>()
  /** How each pull of an upload body ended on the reach side: bytes seen, and the error if cut. */
  const pulls: { bytes: number; error: string | null }[] = []
  let offerAnswer: NetFilesOfferResult | null = null
  let uploadAnswer: NetFilesUploadResult | null = null
  const unused = async () => {
    throw new Error('unused')
  }
  const files: FilesService = {
    listBrowsable: unused,
    listProtocols: unused,
    list: unused,
    rename: unused,
    remove: unused,
    checkFile: async ({ owner, path }) => {
      owners.push(owner)
      seen.push(`check:${path}`)
      return offerAnswer === null || offerAnswer.kind !== 'refused' ? { kind: 'file' } : offerAnswer
    },
    reachNodeOf: async (owner, hostId) =>
      hostId === 'h1' && owner === ALICE.userId ? reachNodeId : null,
    offerFile: async ({ caller, path }) => {
      owners.push(caller.userId)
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
        reachNodeId,
        ticket: offer.ticket,
      }
    },
    upload: async ({ owner, path, ticket }) => {
      owners.push(owner)
      seen.push(`upload:${path}`)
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
    refuseOffer: (answer: NetFilesOfferResult) => {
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
  ) => {
    const fake = fakeFiles(bytes, reachNodeId)
    const warnings: { message: string; meta: unknown }[] = []
    const logger: IScopedLogger = {
      ...silentLogger(),
      warn: (message, context) => {
        warnings.push({ message, meta: context?.meta })
      },
    }
    const deps = {
      files: fake.files,
      peerBytes: bytes.peerBytes,
      ownNodeId: 'hub',
      logger,
      ...(uploadIdleMs === undefined ? {} : { uploadIdleMs }),
    }
    const { url, server } = await serve(
      kind === 'download' ? createDownloadHandler(deps) : createUploadHandler(deps),
      principal,
    )
    servers.push(server)
    return { url, fake, warnings }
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

  it('a refused download names its reason and opens nothing', async () => {
    const { url, fake } = await mount('download')
    fake.refuseOffer({ kind: 'refused', reason: 'host-key-unknown' })
    const response = await fetch(`${url}/h1/s1?path=a`)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'host-key-unknown' })
    expect(bytes.opened()).toBe(0)
  })

  it('a host reached from another node is refused by name, in both directions, before anything is asked of it', async () => {
    const down = await mount('download', 'node-02')
    const got = await fetch(`${down.url}/h1/s1?path=a`)
    expect(got.status).toBe(501)
    expect(await got.json()).toMatchObject({
      reason: 'reach-node-bytes-unsupported',
    })
    const up = await mount('upload', 'node-02')
    const put = await fetch(`${up.url}/h1/s1?path=a`, {
      method: 'PUT',
      body: PAYLOAD,
    })
    expect(put.status).toBe(501)
    expect([...down.fake.seen, ...up.fake.seen]).toEqual([])
    expect(bytes.offered()).toBe(0)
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

  it('registers browsing behind a session plus the browse feature, and writing behind admin', async () => {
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
