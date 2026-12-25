import {
  type AddonApi,
  type IScopedLogger,
  type NetReachDoneResult,
  type NetReachRefusal,
  type NetReachListResult,
  type NetReachProbeResult,
  type NetReachOfferResult,
  type NetReachReadOfferResult,
  type NetReachSaveResult,
  type NetReachScanResult,
  type NetReachShellOfferResult,
  type NetReachStreamOfferResult,
  type NetReachSignIn,
  type NetReachStatResult,
  type NetReachTcpProbeResult,
  type NetShareBackend,
  type NetReachSshTarget,
  type NetReachWrittenResult,
  type NetShareRoute,
  type NetReadRange,
  type NetReadTransport,
  type NetSaveContent,
  type NetSaveGuard,
  type NetShareWriteMode,
  type PeerBytesTicket,
  isCapMethodAbsent,
  nodePin,
} from '@dominevo/types'

/** One file to open from a share, whole or in part, over the transport the hub can take from that node. */
export interface ReadRequest {
  readonly hostId: string
  readonly route: NetShareRoute
  readonly path: string
  readonly range: NetReadRange | null
  readonly onlyIfStamp: string | null
  readonly transport: NetReadTransport
}

/** One text to save, without its bytes. */
export interface SaveRequest {
  readonly hostId: string
  readonly route: NetShareRoute
  readonly path: string
  readonly guard: NetSaveGuard
  readonly content: NetSaveContent
}

/**
 * The hub's door to one node's connector. Every method names the node the
 * connection must ORIGINATE on; the pin is transport-level (`nodePin`).
 */
export interface ReachPort {
  scanSshHostKey(nodeId: string, address: string, port: number): Promise<NetReachScanResult>
  shareList(nodeId: string, route: NetShareRoute, path: string): Promise<NetReachListResult>
  shareStat(
    nodeId: string,
    route: NetShareRoute,
    path: string,
    checkWrite: boolean,
  ): Promise<NetReachStatResult>
  /** A node that predates ranges offers the whole file and says `ranges: false`. */
  shareOfferRead(nodeId: string, request: ReadRequest): Promise<NetReachReadOfferResult>
  shareSaveFromTicket(
    nodeId: string,
    request: SaveRequest,
    ticket: PeerBytesTicket,
  ): Promise<NetReachSaveResult>
  shareOfferSaveStream(nodeId: string, request: SaveRequest): Promise<NetReachStreamOfferResult>
  shareOfferFile(nodeId: string, route: NetShareRoute, path: string): Promise<NetReachOfferResult>
  shareMkdir(nodeId: string, route: NetShareRoute, path: string): Promise<NetReachDoneResult>
  shareRename(
    nodeId: string,
    route: NetShareRoute,
    from: string,
    to: string,
  ): Promise<NetReachDoneResult>
  shareRemove(
    nodeId: string,
    route: NetShareRoute,
    path: string,
    recursive: boolean,
  ): Promise<NetReachDoneResult>
  shareWriteFromTicket(
    nodeId: string,
    route: NetShareRoute,
    path: string,
    ticket: PeerBytesTicket,
    mode: NetShareWriteMode,
  ): Promise<NetReachWrittenResult>
  /** Reach the server and sign in as the protocol does, then hang up. */
  shareProbe(nodeId: string, route: NetShareRoute): Promise<NetReachProbeResult>
  /** What this node can serve per share protocol. An older node serves sftp only. */
  shareBackends(nodeId: string): Promise<readonly NetShareBackend[]>
  /** Open a TCP connection from the node and hang up (no sign-in, no key scan). */
  tcpProbe(nodeId: string, address: string, port: number): Promise<NetReachTcpProbeResult>
  /** The node opens the shell and offers it as a node stream (planning#1168). */
  sshOfferShell(
    nodeId: string,
    hostId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    size: { readonly cols: number; readonly rows: number },
  ): Promise<NetReachShellOfferResult>
  shareOfferDownloadStream(
    nodeId: string,
    hostId: string,
    route: NetShareRoute,
    path: string,
  ): Promise<NetReachStreamOfferResult>
  shareOfferUploadStream(
    nodeId: string,
    hostId: string,
    route: NetShareRoute,
    path: string,
    mode: NetShareWriteMode,
  ): Promise<NetReachStreamOfferResult>
  /**
   * True only when the registry ANSWERED and no provider of the connector is on that node.
   * An unanswered or unreadable registry is `false`: not knowing is not offline, and the call
   * itself then fails by name. Asked BEFORE any keychain read.
   */
  nodeOffline(nodeId: string): Promise<boolean>
  /** The nodes that currently provide the connector; empty when the registry could not be read. */
  reachNodes(): Promise<readonly string[]>
}

/** The generated client, narrowed — never a hand-written copy of the cap. */
export type NetReachClient = {
  readonly netReach: Pick<
    AddonApi['netReach'],
    | 'scanSshHostKey'
    | 'sshOfferShell'
    | 'shareList'
    | 'shareStat'
    | 'shareOfferRead'
    | 'shareSaveFromTicket'
    | 'shareOfferSaveStream'
    | 'shareOfferFile'
    | 'shareMkdir'
    | 'shareRename'
    | 'shareRemove'
    | 'shareWriteFromTicket'
    | 'shareProbe'
    | 'shareBackends'
    | 'tcpProbe'
    | 'shareOfferDownloadStream'
    | 'shareOfferUploadStream'
    | 'sftpList'
    | 'sftpOfferFile'
    | 'sftpRename'
    | 'sftpRemove'
    | 'sftpWriteFromTicket'
    | 'sftpOfferDownloadStream'
    | 'sftpOfferUploadStream'
  >
  readonly capabilities: Pick<AddonApi['capabilities'], 'getCapability'>
}

/** A node that predates a `share*` method and has no older equivalent: the operator must update it. */
const nodeOutdated = (nodeId: string, what: string): NetReachRefusal => ({
  kind: 'refused',
  reason: 'node-outdated',
  detail: `update the agent on ${nodeId}: it cannot ${what}`,
})

/**
 * Run a `share*` call; when that node does not provide the method (a rollout in progress), retry
 * through the `sftp*` method that does the same, or refuse `node-outdated` when none does.
 */
async function withFallback<T>(
  nodeId: string,
  what: string,
  current: () => Promise<T>,
  legacy: (() => Promise<T>) | null,
): Promise<T | NetReachRefusal> {
  try {
    return await current()
  } catch (err) {
    if (!isCapMethodAbsent(err)) throw err
    return legacy === null ? nodeOutdated(nodeId, what) : legacy()
  }
}

/** The `sftp*` fallback of a route, or `null` when the route's protocol never had one. */
type LegacyConnection = Extract<NetShareRoute, { protocol: 'sftp' }>['connection']
const legacyOf = <T>(
  route: NetShareRoute,
  run: (connection: LegacyConnection) => Promise<T>,
): (() => Promise<T>) | null => (route.protocol === 'sftp' ? () => run(route.connection) : null)

/** What an older node (without `shareBackends`) serves. */
const SFTP_ONLY: readonly NetShareBackend[] = [
  { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
]

export function createReachPort(api: NetReachClient, logger?: IScopedLogger): ReachPort {
  const pin = nodePin
  /** The whole file from a node that cannot offer a part: said as it is, never as the part asked for. */
  const wholeFile = async (
    nodeId: string,
    { hostId, route, path, transport }: ReadRequest,
  ): Promise<NetReachReadOfferResult> => {
    const whole = { kind: 'offered', modifiedAt: null, ranges: false, part: null } as const
    if (transport === 'ticket') {
      const file = await port.shareOfferFile(nodeId, route, path)
      if (file.kind === 'refused') return file
      const { name, size, ticket } = file
      return { ...whole, name, size, source: { transport, ticket } }
    }
    const file = await port.shareOfferDownloadStream(nodeId, hostId, route, path)
    if (file.kind === 'refused') return file
    if (file.size === null)
      return {
        kind: 'refused',
        reason: 'failed',
        detail: 'the node did not say how big the file is',
      }
    return {
      ...whole,
      name: file.name,
      size: file.size,
      source: { transport, offer: file.offer },
    }
  }
  const port: ReachPort = {
    shareStat: (nodeId, route, path, checkWrite) =>
      withFallback(
        nodeId,
        'describe a file',
        () => api.netReach.shareStat.mutate({ route, path, checkWrite }, pin(nodeId)),
        null,
      ),
    shareOfferRead: (nodeId, request) =>
      withFallback(
        nodeId,
        'open a file',
        () => api.netReach.shareOfferRead.mutate({ ...request }, pin(nodeId)),
        () => wholeFile(nodeId, request),
      ),
    shareSaveFromTicket: (nodeId, request, ticket) =>
      withFallback(
        nodeId,
        'save a text',
        () => api.netReach.shareSaveFromTicket.mutate({ ...request, ticket }, pin(nodeId)),
        null,
      ),
    shareOfferSaveStream: (nodeId, request) =>
      withFallback(
        nodeId,
        'save a text',
        () => api.netReach.shareOfferSaveStream.mutate({ ...request }, pin(nodeId)),
        null,
      ),
    scanSshHostKey: (nodeId, address, port) =>
      api.netReach.scanSshHostKey.mutate({ address, port }, pin(nodeId)),
    shareList: (nodeId, route, path) =>
      withFallback(
        nodeId,
        'list a share',
        () => api.netReach.shareList.mutate({ route, path }, pin(nodeId)),
        legacyOf(route, (c) => api.netReach.sftpList.mutate({ ...c, path }, pin(nodeId))),
      ),
    shareOfferFile: (nodeId, route, path) =>
      withFallback(
        nodeId,
        'offer a file',
        () => api.netReach.shareOfferFile.mutate({ route, path }, pin(nodeId)),
        legacyOf(route, (c) => api.netReach.sftpOfferFile.mutate({ ...c, path }, pin(nodeId))),
      ),
    shareMkdir: (nodeId, route, path) =>
      withFallback(
        nodeId,
        'create a folder',
        () => api.netReach.shareMkdir.mutate({ route, path }, pin(nodeId)),
        null,
      ),
    shareRename: (nodeId, route, from, to) =>
      withFallback(
        nodeId,
        'rename',
        () => api.netReach.shareRename.mutate({ route, from, to }, pin(nodeId)),
        legacyOf(route, (c) => api.netReach.sftpRename.mutate({ ...c, from, to }, pin(nodeId))),
      ),
    shareRemove: (nodeId, route, path, recursive) =>
      withFallback(
        nodeId,
        'remove a folder tree',
        () => api.netReach.shareRemove.mutate({ route, path, recursive }, pin(nodeId)),
        recursive
          ? null
          : legacyOf(route, (c) => api.netReach.sftpRemove.mutate({ ...c, path }, pin(nodeId))),
      ),
    shareWriteFromTicket: (nodeId, route, path, ticket, mode) =>
      withFallback(
        nodeId,
        'replace a file',
        () => api.netReach.shareWriteFromTicket.mutate({ route, path, ticket, mode }, pin(nodeId)),
        mode === 'create'
          ? legacyOf(route, (c) =>
              api.netReach.sftpWriteFromTicket.mutate({ ...c, path, ticket }, pin(nodeId)),
            )
          : null,
      ),
    shareProbe: (nodeId, route) =>
      withFallback(
        nodeId,
        'probe a share',
        () => api.netReach.shareProbe.mutate({ route }, pin(nodeId)),
        legacyOf(route, async (c) => {
          const listed = await api.netReach.sftpList.mutate({ ...c, path: '.' }, pin(nodeId))
          return listed.kind === 'refused' ? listed : { kind: 'reachable' as const }
        }),
      ),
    shareBackends: async (nodeId) => {
      try {
        return await api.netReach.shareBackends.query({}, pin(nodeId))
      } catch (err) {
        if (!isCapMethodAbsent(err)) throw err
        return SFTP_ONLY
      }
    },
    tcpProbe: async (nodeId, address, port) => {
      try {
        return await api.netReach.tcpProbe.mutate({ address, port }, pin(nodeId))
      } catch (err) {
        if (!isCapMethodAbsent(err)) throw err
        return {
          kind: 'refused',
          reason: 'failed',
          detail: `update the agent on ${nodeId}: it cannot probe a TCP port`,
        }
      }
    },
    sshOfferShell: (nodeId, hostId, target, signIn, size) =>
      api.netReach.sshOfferShell.mutate(
        { hostId, target, signIn, cols: size.cols, rows: size.rows },
        nodePin(nodeId),
      ),
    shareOfferDownloadStream: (nodeId, hostId, route, path) =>
      withFallback(
        nodeId,
        'stream a download',
        () => api.netReach.shareOfferDownloadStream.mutate({ hostId, route, path }, pin(nodeId)),
        legacyOf(route, (c) =>
          api.netReach.sftpOfferDownloadStream.mutate({ hostId, ...c, path }, pin(nodeId)),
        ),
      ),
    shareOfferUploadStream: (nodeId, hostId, route, path, mode) =>
      withFallback(
        nodeId,
        'replace a file',
        () =>
          api.netReach.shareOfferUploadStream.mutate({ hostId, route, path, mode }, pin(nodeId)),
        mode === 'create'
          ? legacyOf(route, (c) =>
              api.netReach.sftpOfferUploadStream.mutate({ hostId, ...c, path }, pin(nodeId)),
            )
          : null,
      ),
    reachNodes: async () => {
      try {
        const info = await api.capabilities.getCapability.query({ name: 'net-reach' })
        if (info === null || info.perNode === undefined) return []
        return info.perNode.filter((n) => n.providers.length > 0).map((n) => n.nodeId)
      } catch (err) {
        logger?.debug('net-reach: the registry could not be read, no node list', {
          meta: { detail: err instanceof Error ? err.message : String(err) },
        })
        return []
      }
    },
    nodeOffline: async (nodeId) => {
      try {
        const info = await api.capabilities.getCapability.query({
          name: 'net-reach',
        })
        if (info === null || info.perNode === undefined) return false
        return !info.perNode.some((n) => n.nodeId === nodeId && n.providers.length > 0)
      } catch (err) {
        logger?.debug(
          'net-reach: the registry could not be read, assuming the node is not offline',
          {
            tags: { nodeId },
            meta: { detail: err instanceof Error ? err.message : String(err) },
          },
        )
        return false
      }
    },
  }
  return port
}
