import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { createServer, type Server } from 'node:https'
import { generateMeshCa, issueMeshLeafForNode } from '@dominevo/server/system'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fetchBundleFromHub,
  HubIdentityMismatchError,
  HubIdentityUnverifiableError,
} from '../fetch-bundle-from-hub'

const body = Buffer.from('AGENTTGZ')
const sha = createHash('sha256').update(body).digest('hex')

interface HubWorld {
  readonly url: string
  readonly pin: string
  readonly sawBearer: () => boolean
}

const servers: Array<Server | ReturnType<typeof createHttpServer>> = []

async function startHub(nodeId: string): Promise<HubWorld> {
  const ca = await generateMeshCa()
  const leaf = await issueMeshLeafForNode(ca, nodeId)
  let bearer = false
  const server = createServer({ key: leaf.keyPem, cert: leaf.certPem }, (req, res) => {
    bearer = req.headers.authorization === 'Bearer good'
    res.end(body)
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return {
    url: `https://127.0.0.1:${address.port}/bundle`,
    pin: new X509Certificate(leaf.certPem).fingerprint256,
    sawBearer: () => bearer,
  }
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  )
})

const opts = { token: 'good', sha256: sha, bytes: body.length }

describe('fetchBundleFromHub: the hub certificate is pinned (planning#1170)', () => {
  it('pulls from the hub whose leaf is the pinned one', async () => {
    const hub = await startHub('hub')
    const out = await fetchBundleFromHub({ ...opts, url: hub.url, hubCertSha256: [hub.pin] })
    expect(out.equals(body)).toBe(true)
  })

  it('refuses a peer presenting another certificate, before the bearer leaves', async () => {
    const real = await startHub('hub')
    const impostor = await startHub('hub')
    await expect(
      fetchBundleFromHub({ ...opts, url: impostor.url, hubCertSha256: [real.pin] }),
    ).rejects.toThrow(HubIdentityMismatchError)
    expect(impostor.sawBearer()).toBe(false)
  })

  it('refuses an https pull that came with no pin, by name, without dialling', async () => {
    const hub = await startHub('hub')
    await expect(fetchBundleFromHub({ ...opts, url: hub.url })).rejects.toThrow(
      HubIdentityUnverifiableError,
    )
    expect(hub.sawBearer()).toBe(false)
  })

  it('pulls over plain http unpinned, as before (the hub LAN HTTP sibling)', async () => {
    let bearer = false
    const server = createHttpServer((req, res) => {
      bearer = req.headers.authorization === 'Bearer good'
      res.end(body)
    })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no TCP address')
    const out = await fetchBundleFromHub({
      ...opts,
      url: `http://127.0.0.1:${address.port}/bundle`,
    })
    expect(out.equals(body)).toBe(true)
    expect(bearer).toBe(true)
  })
})
