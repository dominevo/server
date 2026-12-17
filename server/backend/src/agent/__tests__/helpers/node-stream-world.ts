/**
 * A hub and N agents for node-stream specs (planning#1168): the real hub composition
 * (`createNodeStreamsHub`: broker, provider, upgrade route, proof verifier) over TLS, one real
 * `ctx.nodeStreams` facility per agent dialling it pinned. Only the Moleculer mesh is faked, and
 * it is three functions: who is online, "tell this node to dial", "this node is gone".
 *
 * An agent's `open` reaches the hub provider the way it does in production: the transport
 * stamps the node the call arrived from (`stampCallerNodeId`, what `$hub-cap-fwd` runs), and
 * whatever `callerNodeId` the caller claimed is replaced.
 */
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:https'
import type {
  HubAddressBook,
  IScopedLogger,
  NodeStreamOffer,
  NodeStreamOpenReply,
} from '@dominevo/types'
import {
  createAddonNodeStreamsFacility,
  answerForkedChildSign,
  createForkedChildSigner,
  createLocalTransport,
  LocalChildClient,
  LocalChildRegistry,
  describeMeshLeaf,
  generateMeshCa,
  issueMeshLeafForNode,
  signNodeStreamProof,
  stampCallerNodeId,
  type AddonNodeStreamsFacility,
  type ForkedChildSigner,
  type MeshCertificateRecord,
  type NodeStreamBroker,
  type NodeStreamDialOutcome,
  type NodeStreamProver,
} from '@dominevo/server/system'
import {
  createNodeStreamsHub,
  type NodeStreamsHub,
} from '../../../api/node-streams/node-streams-hub.js'

export const quietLogger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quietLogger,
  withTags: () => quietLogger,
}

export interface NodeStreamWorld {
  /** Every warn/error line the hub and the facilities logged, to name a refusal's cause. */
  readonly logLines: readonly string[]
  readonly hub: NodeStreamsHub
  readonly broker: NodeStreamBroker
  readonly facilities: ReadonlyMap<string, AddonNodeStreamsFacility>
  /** The `callerNodeId` each `open` carried AFTER the transport stamped it, in order. */
  readonly stamped: readonly string[]
  /** Per forked agent: the runner's parent-side signer, to observe what it was asked and told. */
  readonly forkedSigners: ReadonlyMap<string, ForkedChildSigner>
  /** `$node.disconnected` for `nodeId`. */
  disconnect(nodeId: string): void
  close(): Promise<void>
}

function addressBook(base: string): HubAddressBook {
  const none = { flagged: null, resolved: null, source: 'none' } as const
  return {
    rows: [],
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'none' },
      notificationTaps: none,
      internal: { flagged: null, resolved: base, source: 'none' },
      publicEndpoint: none,
    },
    appLinkHub: null,
    listenerOrigins: [],
  }
}

export interface NodeStreamWorldOptions {
  /**
   * Agents whose addon runs in a FORKED runner: it holds no mesh key and asks its parent over the
   * real UDS link to sign (planning#1168). The parent holds the key and the delivery record.
   */
  readonly forkedAgents?: readonly string[]
}

function recordingLogger(sink: string[]): IScopedLogger {
  const record = (level: string) => (message: string, context?: unknown) => {
    sink.push(`${level} ${message} ${JSON.stringify(context ?? null)}`)
  }
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: record('warn'),
    error: record('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export async function startNodeStreamWorld(
  agentIds: readonly string[],
  options: NodeStreamWorldOptions = {},
): Promise<NodeStreamWorld> {
  const ca = await generateMeshCa()
  const hubLeaf = await issueMeshLeafForNode(ca, 'hub')
  const pin = new X509Certificate(hubLeaf.certPem).fingerprint256
  const records: MeshCertificateRecord[] = []
  const record = (nodeId: string, certPem: string, issuedVia: 'boot' | 'enroll') => {
    const d = describeMeshLeaf(certPem)
    records.push({
      nodeId,
      serial: d.serial,
      fingerprint: d.fingerprint,
      notBefore: d.notBefore,
      notAfter: d.notAfter,
      issuedAt: d.notBefore,
      issuedVia,
      revokedAt: null,
      revokedReason: null,
    })
  }
  record('hub', hubLeaf.certPem, 'boot')

  const logLines: string[] = []
  const worldLogger = recordingLogger(logLines)
  const online = new Set<string>(agentIds)
  const goneListeners = new Set<(nodeId: string) => void>()
  const facilities = new Map<string, AddonNodeStreamsFacility>()
  const stamped: string[] = []
  const forkedSigners = new Map<string, ForkedChildSigner>()
  const forkedClose: Array<() => Promise<void>> = []
  const forkedRunnerId = (nodeId: string): string => `runner-of-${nodeId}`

  let httpsPort = 0
  const hub = createNodeStreamsHub({
    mesh: {
      nodeId: 'hub',
      isNodeOnline: (nodeId) => online.has(nodeId),
      dispatchNodeStreamDial: async (nodeId, instruction): Promise<NodeStreamDialOutcome> => {
        const facility = facilities.get(nodeId)
        if (facility === undefined) {
          return {
            status: 'refused',
            code: 'node-unsupported',
            detail: `no facility on ${nodeId}`,
          }
        }
        // A parent that forks the addon records WHICH runner it handed the session to.
        forkedSigners.get(nodeId)?.noteDelivered(forkedRunnerId(nodeId), instruction.sessionId)
        return facility.acceptDial(instruction)
      },
      onNodeGone: (listener) => {
        goneListeners.add(listener)
        return () => goneListeners.delete(listener)
      },
    },
    logger: worldLogger,
    get httpsPort() {
      return httpsPort
    },
    localNetwork: () => ({
      getAddresses: async () => addressBook(`https://127.0.0.1:${httpsPort}`),
    }),
    registry: () => ({
      list: (nodeId) => records.filter((r) => nodeId === undefined || r.nodeId === nodeId),
      isRevoked: (serial) => records.some((r) => r.serial === serial && r.revokedAt !== null),
    }),
    hubCertPins: () => [pin],
  })

  const server: Server = createServer({
    key: hubLeaf.keyPem,
    cert: hubLeaf.certPem,
  })
  server.on('upgrade', (req, socket, head) => {
    if (!hub.upgrade(req, socket, head)) socket.destroy()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  httpsPort = address.port

  for (const nodeId of agentIds) {
    const issued = await issueMeshLeafForNode(ca, nodeId)
    record(nodeId, issued.certPem, 'enroll')
    const key = createPrivateKey(issued.keyPem)
    const requestTicket = async (offer: NodeStreamOffer): Promise<NodeStreamOpenReply> => {
      // What `$hub-cap-fwd` does with the call: the claimed node is dropped, the real one set.
      const carried = stampCallerNodeId(
        'node-streams',
        { offer, callerNodeId: 'a-node-the-caller-made-up' },
        nodeId,
      )
      const callerNodeId: unknown = Reflect.get(Object(carried), 'callerNodeId')
      stamped.push(typeof callerNodeId === 'string' ? callerNodeId : '')
      return hub.provider.open(
        Object.assign({ offer }, { callerAddonId: 'spec-addon', callerNodeId }),
      )
    }
    let getProver: () => NodeStreamProver = () => async (claims) =>
      signNodeStreamProof(claims, issued.certPem, key)
    if (options.forkedAgents?.includes(nodeId) === true) {
      const signer = createForkedChildSigner({
        getProver: () => async (claims) => signNodeStreamProof(claims, issued.certPem, key),
        logger: worldLogger,
        nodeId,
      })
      forkedSigners.set(nodeId, signer)
      const socketNode = `ns-${process.pid}-${nodeId}-${Math.random().toString(36).slice(2)}`
      const registry = new LocalChildRegistry({
        server: createLocalTransport().createServer(socketNode),
        nodeStreamSigner: (childId, request) => answerForkedChildSign(signer, childId, request),
      })
      await registry.start()
      const child = new LocalChildClient({
        nodeId: socketNode,
        childId: forkedRunnerId(nodeId),
        caps: [],
        dispatch: async () => null,
      })
      await child.start()
      forkedClose.push(async () => {
        await child.close()
        await registry.close()
      })
      // The runner has no key: its prover is one question to the parent.
      getProver = () => async (claims) => ({
        ...claims,
        ...(await child.signNodeStreamProof(claims)),
      })
    }
    facilities.set(
      nodeId,
      createAddonNodeStreamsFacility({
        addonId: 'spec-addon',
        logger: worldLogger,
        nodeId,
        requestTicket,
        getProver,
      }),
    )
  }

  return {
    logLines,
    hub,
    broker: hub.broker,
    facilities,
    stamped,
    forkedSigners,
    disconnect: (nodeId) => {
      online.delete(nodeId)
      for (const listener of [...goneListeners]) listener(nodeId)
    },
    close: async () => {
      for (const facility of facilities.values()) await facility.dispose()
      for (const closeChild of forkedClose) await closeChild()
      hub.shutdown()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
