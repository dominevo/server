/**
 * A real node-stream world over TLS for facility specs (planning#1168): an
 * `https` server presenting a self-made leaf, whose upgrade handler is the shape
 * of the hub route (bearer + hello header -> broker.redeem -> handleUpgrade ->
 * broker.arrive), and facilities that dial it pinned. No fakes between sockets.
 * The "provider" is a few lines: mint two tickets, tell the offering facility to
 * dial, hand the opener its own.
 */
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:https'
import {
  NodeStreamDialProofSchema,
  type NodeStreamOffer,
  type NodeStreamOpenReply,
  NodeStreamRoleSchema,
  type NodeStreamTicket,
} from '@dominevo/types'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import {
  type AddonNodeStreamsFacility,
  type AddonNodeStreamsFacilityArgs,
  createAddonNodeStreamsFacility,
} from '../../moleculer/addon-node-streams-facility.js'
import { generateMeshCa, issueMeshLeafForNode } from '../../moleculer/mesh-mtls/mesh-ca.js'
import type { NodeStreamProver } from '../mesh-dial-identity.js'
import { createNodeStreamBroker, type NodeStreamBroker } from '../node-stream-broker.js'
import { signNodeStreamProof, verifyNodeStreamProofSignature } from '../node-stream-proof.js'
import { NODE_STREAM_WS_SERVER_OPTIONS } from '../node-stream-splice.js'
import { NODE_STREAM_HELLO_HEADER } from '../pinned-hub-dial.js'
import { type LogLine, recordingLogger } from './node-stream-harness.js'

const HelloSchema = z.object({ role: NodeStreamRoleSchema, proof: NodeStreamDialProofSchema })

export interface SeenRequest {
  readonly url: string
  readonly authorization: string | undefined
}

export interface TlsWorld {
  readonly broker: NodeStreamBroker
  readonly pin: string
  readonly url: string
  readonly lines: LogLine[]
  readonly requests: SeenRequest[]
  /** A prover for `nodeId`: a real leaf from the world's mesh CA. */
  proverFor(nodeId: string): Promise<NodeStreamProver>
  /** A facility for `addonId` on `nodeId`, wired to this world's broker. */
  facility(
    nodeId: string,
    addonId: string,
    options?: Partial<AddonNodeStreamsFacilityArgs> & { readonly ticketGate?: Promise<void> },
  ): Promise<AddonNodeStreamsFacility>
  close(): Promise<void>
}

export async function startTlsWorld(
  options: { readonly now?: () => number } = {},
): Promise<TlsWorld> {
  const { logger, lines } = recordingLogger()
  const ca = await generateMeshCa()
  const hub = await issueMeshLeafForNode(ca, 'hub')
  const pin = new X509Certificate(hub.certPem).fingerprint256
  const broker = createNodeStreamBroker({
    logger,
    verifyProof: ({ proof }) =>
      proof.hubCertSha256 === pin && verifyNodeStreamProofSignature(proof)
        ? { ok: true }
        : { ok: false, reason: 'proof does not verify' },
  })
  const wss = new WebSocketServer({ noServer: true, ...NODE_STREAM_WS_SERVER_OPTIONS })
  const requests: SeenRequest[] = []
  const server: Server = createServer({ key: hub.keyPem, cert: hub.certPem })
  server.on('upgrade', (req, socket, head) => {
    const authorization = req.headers.authorization
    requests.push({ url: req.url ?? '', authorization })
    const token = (authorization ?? '').replace(/^Bearer /, '')
    const raw = req.headers[NODE_STREAM_HELLO_HEADER]
    let hello: z.infer<typeof HelloSchema> | null = null
    try {
      const parsed = HelloSchema.safeParse(
        JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8')),
      )
      hello = parsed.success ? parsed.data : null
    } catch {
      hello = null
    }
    if (hello === null) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    void broker.redeem({ token, role: hello.role, proof: hello.proof }).then((result) => {
      if (result.kind === 'refused') {
        socket.end(`HTTP/1.1 ${result.status} ${result.code}\r\nConnection: close\r\n\r\n`)
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => broker.arrive(result.sessionId, result.role, ws))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('tls world: no TCP address')
  const url = `wss://127.0.0.1:${address.port}/_kernel/node-stream`

  const facilities = new Map<string, AddonNodeStreamsFacility>()
  const made: AddonNodeStreamsFacility[] = []
  const proverFor = async (nodeId: string): Promise<NodeStreamProver> => {
    const leaf = await issueMeshLeafForNode(ca, nodeId)
    const key = createPrivateKey(leaf.keyPem)
    return async (claims) => signNodeStreamProof(claims, leaf.certPem, key)
  }

  const ticketOf = (
    minted: { token: string; expiresAtMs: number },
    sessionId: string,
  ): NodeStreamTicket => ({
    url,
    token: minted.token,
    hubCertSha256: [pin],
    sessionId,
    expiresAtMs: minted.expiresAtMs,
  })

  return {
    broker,
    pin,
    url,
    lines,
    requests,
    proverFor,
    facility: async (nodeId, addonId, extra = {}) => {
      const prover = await proverFor(nodeId)
      const { ticketGate, ...rest } = extra
      const requestTicket = async (offer: NodeStreamOffer): Promise<NodeStreamOpenReply> => {
        const minted = broker.mint({
          purpose: offer.purpose,
          addonId: offer.addonId,
          openerNodeId: nodeId,
          offererNodeId: offer.nodeId,
        })
        if (minted.kind === 'refused') {
          return { status: 'refused', code: minted.code, detail: minted.detail }
        }
        const peer = facilities.get(offer.nodeId)
        if (peer === undefined)
          return { status: 'refused', code: 'node-offline', detail: 'no such node' }
        const outcome = await peer.acceptDial({
          offerId: offer.offerId,
          addonId: offer.addonId,
          sessionId: minted.sessionId,
          ticket: ticketOf(minted.offerer, minted.sessionId),
        })
        if (outcome.status === 'refused') {
          broker.cancel(minted.sessionId, 'error')
          return { status: 'refused', code: outcome.code, detail: outcome.detail }
        }
        if (ticketGate !== undefined) await ticketGate
        return { status: 'ok', ticket: ticketOf(minted.opener, minted.sessionId) }
      }
      const facility = createAddonNodeStreamsFacility({
        addonId,
        logger,
        nodeId,
        requestTicket,
        getProver: () => prover,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...rest,
      })
      facilities.set(nodeId, facility)
      made.push(facility)
      return facility
    },
    close: async () => {
      for (const facility of made) await facility.dispose()
      broker.shutdown()
      wss.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
