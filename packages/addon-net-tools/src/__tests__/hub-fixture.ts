import type {
  AddonNodeStreams,
  AddonPeerBytes,
  CapCaller,
  IScopedLogger,
  NetFileEntry,
  NetHost,
  NetKnownHost,
  NetReachListResult,
  NetReachOfferResult,
  NetReachProbeResult,
  NetReachReadOfferResult,
  NetReachRefusal,
  NetReachStatResult,
  NetReachScanResult,
  NetReachShellOfferResult,
  NetReachStreamOfferResult,
  NetReachSignIn,
  NetReachTcpProbeResult,
  NetShareBackend,
  NetShareRoute,
  NetSshHostKey,
} from '@dominevo/types'
import {
  makeInMemoryRecords,
  type NetHostInput,
  NetHostInputSchema,
  NetShareInputSchema,
} from '@dominevo/types'
import { createHostRegistry, type NetShareInput } from '../hosts/host-registry.js'
import { createIdentityVault, type OwnedIdentity } from '../hosts/identity-vault.js'
import { createTrustLedger } from '../hosts/trust-ledger.js'
import { unservedOnNodeDetail } from '../reach/share-backend.js'
import { createFilesProvider, createRouteResolver } from '../hub/files-provider.js'
import { createHostsProvider } from '../hub/hosts-provider.js'
import type { ReachPort } from '../reach-port.js'
import { memoryCell } from '../state-cell.js'
import { netToolsRecordKinds } from '../transfers/record-kinds.js'
import { createTransferEngine } from '../transfers/transfer-engine.js'
import { createTransferStore, type TransferStore } from '../transfers/transfer-store.js'
import { ADMIN, ALICE, BOB, filesAs, hostsAs } from './callers.js'

export { ADMIN, ALICE, BOB }

export const keyOf = (letter: string): NetSshHostKey => ({
  keyType: 'ssh-ed25519',
  sha256: `SHA256:${letter.repeat(43)}`,
})

/** What an operator's form sends, with the defaults the router would apply. */
export const hostInput = (input: NetHostInput) => NetHostInputSchema.parse(input)
export const shareInput = (input: NetShareInput) => NetShareInputSchema.parse(input)

/** One call the hub made to a node's connector — what was sent, and from where. */
export interface ReachCall {
  readonly op:
    | 'scan'
    | 'list'
    | 'offer'
    | 'rename'
    | 'remove'
    | 'mkdir'
    | 'probe'
    | 'write'
    | 'shell'
    | 'offer-read'
    | 'save'
    | 'offer-save'
    | 'stat'
    | 'offer-upload'
    | 'node-offline'
    | 'tcp-probe'
  readonly nodeId: string
  readonly target?: NetShareRoute['connection']['target']
  readonly signIn?: NetReachSignIn
  readonly path?: string
  readonly to?: string
  readonly hostId?: string
  readonly port?: number
  /** Which protocol arm the call carried. */
  readonly protocol?: string
  /** The smb arm's connection settings. */
  readonly smb?: {
    readonly signing: string
    readonly encryption: string
    readonly minDialect: string
  }
  readonly mode?: string
  /** Whether a stat also asked if the file can be written. */
  readonly checkWrite?: boolean
  readonly recursive?: boolean
}

export function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** What a share call carried, flattened the way the specs read it. */
const pinOf = (route: NetShareRoute): string | null =>
  'pinnedSha256' in route.connection.target ? route.connection.target.pinnedSha256 : null

const fromRoute = (route: NetShareRoute) => ({
  protocol: route.protocol,
  target: route.connection.target,
  signIn: route.connection.signIn,
  ...(route.protocol === 'smb'
    ? {
        smb: {
          signing: route.connection.signing,
          encryption: route.connection.encryption,
          minDialect: route.connection.minDialect,
        },
      }
    : {}),
})

/** What a spec can swap in: the reach port, and the byte transports the transfer engine pipes through. */
export interface HubFixtureOptions {
  readonly reach?: ReachPort
  readonly peerBytes?: AddonPeerBytes
  readonly nodeStreams?: AddonNodeStreams
  readonly ownNodeId?: string
  readonly backoffMs?: readonly number[]
  readonly idleMs?: number
  readonly logger?: IScopedLogger
}

export function hubFixture(
  initialIdentities: readonly OwnedIdentity[] = [],
  options: HubFixtureOptions = {},
) {
  let clock = 1_000
  const startedAt = Date.now()
  /** The fixture's clock moves when a spec says so, and with real time too, so a timer-driven wait elapses. */
  const tick = (): number => clock + (Date.now() - startedAt)
  let ids = 0
  const calls: ReachCall[] = []
  /** What every folder holds, as the reach side lists it. */
  const listing: { entries: readonly NetFileEntry[] } = { entries: [] }
  /** The key the "server" presents now; swap it to simulate a reinstall or an impostor. */
  const presenting = { key: keyOf('a') }
  /** Nodes the registry reports as gone, and what a stream offer answers (a refusal, or an offer). */
  const offline = new Set<string>()
  const streamAnswer: {
    shell: NetReachShellOfferResult
    read: NetReachReadOfferResult
    save: NetReachStreamOfferResult
    stat: NetReachStatResult
    upload: NetReachStreamOfferResult
  } = {
    shell: { kind: 'refused', reason: 'failed', detail: 'no shell scripted' },
    read: { kind: 'refused', reason: 'failed', detail: 'no read scripted' },
    save: { kind: 'refused', reason: 'failed', detail: 'no save scripted' },
    stat: { kind: 'refused', reason: 'failed', detail: 'no stat scripted' },
    upload: { kind: 'refused', reason: 'failed', detail: 'no upload scripted' },
  }
  let backends: readonly NetShareBackend[] = [
    { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
  ]
  let tcpProbeAnswer: NetReachTcpProbeResult = { kind: 'open', latencyMs: 3 }
  const reachNodes = new Set<string>(['hub', 'node-02'])
  const perNodeBackends = new Map<string, readonly NetShareBackend[] | 'unreachable'>()
  /** What a real node answers for a protocol it does not serve (ready): the refusal that names node and cause. */
  const unservedBy = (nodeId: string, route: NetShareRoute): NetReachRefusal | null => {
    const own = perNodeBackends.get(nodeId)
    const adverts = own === undefined || own === 'unreachable' ? backends : own
    const advert = adverts.find((a) => a.protocol === route.protocol)
    if (advert !== undefined && advert.state === 'ready') return null
    return {
      kind: 'refused',
      reason: 'kind-not-supported',
      detail: unservedOnNodeDetail(
        route.protocol,
        nodeId,
        advert?.detail ?? 'the node does not serve it',
      ),
    }
  }
  const scripted: ReachPort = {
    sshOfferShell: async (nodeId, hostId, target, signIn) => {
      calls.push({ op: 'shell', nodeId, hostId, target, signIn })
      return streamAnswer.shell
    },
    shareOfferDownloadStream: async () => {
      throw new Error('unused')
    },
    shareStat: async (nodeId, route, path, checkWrite) => {
      calls.push({ op: 'stat', nodeId, ...fromRoute(route), path, checkWrite })
      return streamAnswer.stat
    },
    shareOfferRead: async (nodeId, { hostId, route, path }) => {
      calls.push({ op: 'offer-read', nodeId, hostId, ...fromRoute(route), path })
      return streamAnswer.read
    },
    shareSaveFromTicket: async (nodeId, { hostId, route, path, guard }) => {
      calls.push({ op: 'save', nodeId, hostId, ...fromRoute(route), path, mode: guard.mode })
      return { kind: 'changed', current: null }
    },
    shareOfferSaveStream: async (nodeId, { hostId, route, path, guard }) => {
      calls.push({ op: 'offer-save', nodeId, hostId, ...fromRoute(route), path, mode: guard.mode })
      return streamAnswer.save
    },
    shareOfferUploadStream: async (nodeId, hostId, route, path, mode) => {
      calls.push({ op: 'offer-upload', nodeId, hostId, ...fromRoute(route), path, mode })
      return streamAnswer.upload
    },
    shareBackends: async (nodeId) => {
      const own = perNodeBackends.get(nodeId)
      if (own === 'unreachable') throw new Error(`node ${nodeId} did not answer`)
      return own ?? backends
    },
    tcpProbe: async (_nodeId, _address, port) => {
      calls.push({ op: 'tcp-probe', nodeId: _nodeId, port })
      return tcpProbeAnswer
    },
    reachNodes: async () => [...reachNodes],
    nodeOffline: async (nodeId) => {
      calls.push({ op: 'node-offline', nodeId })
      return offline.has(nodeId)
    },
    scanSshHostKey: async (nodeId, _address, port): Promise<NetReachScanResult> => {
      calls.push({ op: 'scan', nodeId, port })
      return { kind: 'presented', hostKey: presenting.key }
    },
    shareList: async (nodeId, route, path): Promise<NetReachListResult> => {
      calls.push({ op: 'list', nodeId, ...fromRoute(route), path })
      const unserved = unservedBy(nodeId, route)
      if (unserved !== null) return unserved
      return route.protocol === 'smb' || pinOf(route) === presenting.key.sha256
        ? { kind: 'listed', path, entries: listing.entries }
        : {
            kind: 'refused',
            reason: 'host-key-changed',
            presented: presenting.key,
          }
    },
    shareOfferFile: async (nodeId, route, path): Promise<NetReachOfferResult> => {
      calls.push({ op: 'offer', nodeId, ...fromRoute(route), path })
      return {
        kind: 'offered',
        name: 'file',
        size: 1,
        ticket: {
          url: 'http://127.0.0.1:1/t',
          hostNodeId: nodeId,
          expiresAtMs: 1,
          declaredBytes: 1,
        },
      }
    },
    shareMkdir: async (nodeId, route, path) => {
      calls.push({ op: 'mkdir', nodeId, ...fromRoute(route), path })
      const unserved = unservedBy(nodeId, route)
      if (unserved !== null) return unserved
      return { kind: 'done' }
    },
    shareRename: async (nodeId, route, from, to) => {
      calls.push({ op: 'rename', nodeId, ...fromRoute(route), path: from, to })
      return { kind: 'done' }
    },
    shareRemove: async (nodeId, route, path, recursive) => {
      calls.push({ op: 'remove', nodeId, ...fromRoute(route), path, recursive })
      return { kind: 'done' }
    },
    shareWriteFromTicket: async (nodeId, route, path, _ticket, mode) => {
      calls.push({ op: 'write', nodeId, ...fromRoute(route), path, mode })
      return { kind: 'written', bytes: 7 }
    },
    shareProbe: async (nodeId, route): Promise<NetReachProbeResult> => {
      calls.push({ op: 'probe', nodeId, ...fromRoute(route) })
      return pinOf(route) === presenting.key.sha256
        ? { kind: 'reachable' }
        : { kind: 'refused', reason: 'host-key-changed', presented: presenting.key }
    },
  }
  const hostsCell = memoryCell<readonly NetHost[]>([])
  const knownHostsCell = memoryCell<readonly NetKnownHost[]>([])
  const identitiesCell = memoryCell<readonly OwnedIdentity[]>(initialIdentities)
  const newId = (): string => `id-${++ids}`
  const registry = createHostRegistry({
    hosts: hostsCell,
    now: () => clock,
    newId,
  })
  const vault = createIdentityVault({ identities: identitiesCell, newId })
  const ledger = createTrustLedger({
    knownHosts: knownHostsCell,
    now: () => clock,
  })
  const reach = options.reach ?? scripted
  const logger = options.logger ?? silentLogger()
  const router = createRouteResolver({ registry, vault, ledger })
  const records = makeInMemoryRecords('net-tools')
  const declared = records.records.declare(netToolsRecordKinds)
  const inner = createTransferStore(records.records)
  /** The kinds are declared before the first read or write, so the fixture itself stays synchronous. */
  const store: TransferStore = {
    putJob: async (job) => (await declared, inner.putJob(job)),
    getJob: async (id) => (await declared, inner.getJob(id)),
    jobsOf: async (owner) => (await declared, inner.jobsOf(owner)),
    allJobs: async () => (await declared, inner.allJobs()),
    putItems: async (items) => (await declared, inner.putItems(items)),
    itemsOf: async (id) => (await declared, inner.itemsOf(id)),
    deleteJob: async (id) => (await declared, inner.deleteJob(id)),
  }
  const changes: { jobId: string; rev: number }[] = []
  const makeEngine = () =>
    createTransferEngine({
      store,
      router,
      reach,
      pipe: {
        reach,
        peerBytes: options.peerBytes,
        nodeStreams: options.nodeStreams,
        ownNodeId: options.ownNodeId ?? 'hub',
        logger,
        ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
      },
      nodeOf: async (owner, hostId) => (await registry.get(owner, hostId))?.reachNodeId ?? null,
      logger,
      emitChanged: (jobId, rev) => changes.push({ jobId, rev }),
      now: tick,
      newId,
      ...(options.backoffMs === undefined ? {} : { backoffMs: options.backoffMs }),
    })
  const engine = makeEngine()
  const deps = { registry, vault, ledger, reach, logger, router, transfers: engine }
  const hostsProvider = createHostsProvider(deps)
  const filesProvider = createFilesProvider(deps)
  return {
    /** Alice's view of the cap; `as(person)` is anyone else's. */
    hosts: hostsAs(hostsProvider, ALICE),
    files: filesAs(filesProvider, ALICE),
    as: (caller: CapCaller) => ({
      hosts: hostsAs(hostsProvider, caller),
      files: filesAs(filesProvider, caller),
    }),
    filesService: filesProvider,
    router,
    engine,
    /** A second engine over the same records: what a restarted hub builds. */
    newEngine: makeEngine,
    records,
    changes,
    registry,
    vault,
    ledger,
    calls,
    listing,
    presenting,
    offline,
    streamAnswer,
    reach,
    scripted,
    identitiesCell,
    knownHostsCell,
    advance: (ms: number): void => {
      clock += ms
    },
    /** What the scripted reach nodes serve per share protocol; a node in `unreachableNodes` throws. */
    setBackends: (answer: readonly NetShareBackend[]): void => {
      backends = answer
    },
    setBackendsOf: (nodeId: string, answer: readonly NetShareBackend[] | 'unreachable'): void => {
      perNodeBackends.set(nodeId, answer)
    },
    setTcpProbe: (answer: NetReachTcpProbeResult): void => {
      tcpProbeAnswer = answer
    },
  }
}
