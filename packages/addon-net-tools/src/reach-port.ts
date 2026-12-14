import {
  type AddonApi,
  type IScopedLogger,
  type NetReachDoneResult,
  type NetReachRefusal,
  type NetReachListResult,
  type NetReachProbeResult,
  type NetReachOfferResult,
  type NetReachScanResult,
  type NetReachShellOfferResult,
  type NetReachStreamOfferResult,
  type NetReachSignIn,
  type NetReachSshTarget,
  type NetReachWrittenResult,
  type NetShareRoute,
  type NetShareWriteMode,
  type PeerBytesTicket,
  isCapMethodAbsent,
  nodePin,
} from '@dominevo/types'

/**
 * The hub's door to one node's connector. Every method names the node the
 * connection must ORIGINATE on; the pin is transport-level (`nodePin`).
 */
export interface ReachPort {
  scanSshHostKey(nodeId: string, address: string, port: number): Promise<NetReachScanResult>
  shareList(nodeId: string, route: NetShareRoute, path: string): Promise<NetReachListResult>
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
}

/** The generated client, narrowed — never a hand-written copy of the cap. */
export type NetReachClient = {
  readonly netReach: Pick<
    AddonApi['netReach'],
    | 'scanSshHostKey'
    | 'sshOfferShell'
    | 'shareList'
    | 'shareOfferFile'
    | 'shareMkdir'
    | 'shareRename'
    | 'shareRemove'
    | 'shareWriteFromTicket'
    | 'shareProbe'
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

export function createReachPort(api: NetReachClient, logger?: IScopedLogger): ReachPort {
  const pin = nodePin
  return {
    scanSshHostKey: (nodeId, address, port) =>
      api.netReach.scanSshHostKey.mutate({ address, port }, pin(nodeId)),
    shareList: (nodeId, route, path) =>
      withFallback(
        nodeId,
        'list a share',
        () => api.netReach.shareList.mutate({ route, path }, pin(nodeId)),
        () => api.netReach.sftpList.mutate({ ...route.connection, path }, pin(nodeId)),
      ),
    shareOfferFile: (nodeId, route, path) =>
      withFallback(
        nodeId,
        'offer a file',
        () => api.netReach.shareOfferFile.mutate({ route, path }, pin(nodeId)),
        () => api.netReach.sftpOfferFile.mutate({ ...route.connection, path }, pin(nodeId)),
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
        () => api.netReach.sftpRename.mutate({ ...route.connection, from, to }, pin(nodeId)),
      ),
    shareRemove: (nodeId, route, path, recursive) =>
      withFallback(
        nodeId,
        'remove a folder tree',
        () => api.netReach.shareRemove.mutate({ route, path, recursive }, pin(nodeId)),
        recursive
          ? null
          : () => api.netReach.sftpRemove.mutate({ ...route.connection, path }, pin(nodeId)),
      ),
    shareWriteFromTicket: (nodeId, route, path, ticket, mode) =>
      withFallback(
        nodeId,
        'replace a file',
        () => api.netReach.shareWriteFromTicket.mutate({ route, path, ticket, mode }, pin(nodeId)),
        mode === 'create'
          ? () =>
              api.netReach.sftpWriteFromTicket.mutate(
                { ...route.connection, path, ticket },
                pin(nodeId),
              )
          : null,
      ),
    shareProbe: (nodeId, route) =>
      withFallback(
        nodeId,
        'probe a share',
        () => api.netReach.shareProbe.mutate({ route }, pin(nodeId)),
        async () => {
          const listed = await api.netReach.sftpList.mutate(
            { ...route.connection, path: '.' },
            pin(nodeId),
          )
          return listed.kind === 'refused' ? listed : { kind: 'reachable' }
        },
      ),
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
        () =>
          api.netReach.sftpOfferDownloadStream.mutate(
            { hostId, ...route.connection, path },
            pin(nodeId),
          ),
      ),
    shareOfferUploadStream: (nodeId, hostId, route, path, mode) =>
      withFallback(
        nodeId,
        'replace a file',
        () =>
          api.netReach.shareOfferUploadStream.mutate({ hostId, route, path, mode }, pin(nodeId)),
        mode === 'create'
          ? () =>
              api.netReach.sftpOfferUploadStream.mutate(
                { hostId, ...route.connection, path },
                pin(nodeId),
              )
          : null,
      ),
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
}
