import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DataPlaneHandler, NetFilesOfferResult } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDownloadHandler, createUploadHandler } from '../hub/files-data-plane.js'
import type { FilesService, NetFilesUploadResult } from '../hub/files-provider.js'
import { silentLogger } from './hub-fixture.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'

const PAYLOAD = randomBytes(350_000)

/** A files service whose reach side is the loopback peer-bytes: real HTTP, real backpressure. */
function fakeFiles(bytes: LoopbackPeerBytes, reachNodeId: string) {
  const seen: string[] = []
  const stored = new Map<string, Buffer>()
  let offerAnswer: NetFilesOfferResult | null = null
  let uploadAnswer: NetFilesUploadResult | null = null
  const unused = async () => {
    throw new Error('unused')
  }
  const files: FilesService = {
    listBrowsable: unused,
    list: unused,
    rename: unused,
    remove: unused,
    reachNodeOf: async (hostId) => (hostId === 'h1' ? reachNodeId : null),
    offerFile: async ({ path }) => {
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
    upload: async ({ path, ticket }) => {
      seen.push(`upload:${path}`)
      if (uploadAnswer !== null) return uploadAnswer
      const opened = await bytes.peerBytes.open(ticket)
      if (opened.kind !== 'body') throw new Error('source refused')
      const chunks: Buffer[] = []
      for await (const chunk of opened.body.stream) chunks.push(Buffer.from(chunk))
      stored.set(path, Buffer.concat(chunks))
      return { kind: 'written', bytes: Buffer.concat(chunks).length }
    },
  }
  return {
    files,
    seen,
    stored,
    refuseOffer: (answer: NetFilesOfferResult) => {
      offerAnswer = answer
    },
    refuseUpload: (answer: NetFilesUploadResult) => {
      uploadAnswer = answer
    },
  }
}

async function serve(handler: DataPlaneHandler): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => void handler(req, res))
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
  const mount = async (kind: 'download' | 'upload', reachNodeId = 'hub') => {
    const fake = fakeFiles(bytes, reachNodeId)
    const deps = {
      files: fake.files,
      peerBytes: bytes.peerBytes,
      ownNodeId: 'hub',
      logger: silentLogger(),
    }
    const { url, server } = await serve(
      kind === 'download' ? createDownloadHandler(deps) : createUploadHandler(deps),
    )
    servers.push(server)
    return { url, fake }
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
    expect(await got.json()).toMatchObject({ reason: 'reach-node-bytes-unsupported' })
    const up = await mount('upload', 'node-02')
    const put = await fetch(`${up.url}/h1/s1?path=a`, { method: 'PUT', body: PAYLOAD })
    expect(put.status).toBe(501)
    expect([...down.fake.seen, ...up.fake.seen]).toEqual([])
    expect(bytes.offered()).toBe(0)
  })

  it('an upload hands the request body to the reach side, byte for byte', async () => {
    const { url, fake } = await mount('upload')
    const response = await fetch(`${url}/h1/s1?path=in%2Fnew.bin`, { method: 'PUT', body: PAYLOAD })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ kind: 'written', bytes: PAYLOAD.length })
    expect(fake.stored.get('in/new.bin')?.equals(PAYLOAD)).toBe(true)
  })

  it('a refused upload answers its reason and never pulls the body', async () => {
    const { url, fake } = await mount('upload')
    fake.refuseUpload({ kind: 'refused', reason: 'exists', detail: 'taken' })
    const response = await fetch(`${url}/h1/s1?path=a.txt`, { method: 'PUT', body: PAYLOAD })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'exists' })
    expect(bytes.opened()).toBe(0)
  })

  it('refuses a request that names no file or uses the wrong method', async () => {
    const { url, fake } = await mount('download')
    expect((await fetch(`${url}/h1/s1`)).status).toBe(400)
    expect((await fetch(`${url}/h1?path=a`)).status).toBe(400)
    expect((await fetch(`${url}/h1/s1?path=a`, { method: 'POST' })).status).toBe(405)
    expect(fake.seen).toEqual([])
  })
})
