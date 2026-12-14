import {
  type AddonApi,
  type IScopedLogger,
  type NetReachDoneResult,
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
export type NetReachClient = Pick<AddonApi, 'netReach' | 'capabilities'>

export function createReachPort(api: NetReachClient, logger?: IScopedLogger): ReachPort {
  return {
    scanSshHostKey: (nodeId, address, port) =>
      api.netReach.scanSshHostKey.mutate({ address, port }, nodePin(nodeId)),
    shareList: (nodeId, route, path) =>
      api.netReach.shareList.mutate({ route, path }, nodePin(nodeId)),
    shareOfferFile: (nodeId, route, path) =>
      api.netReach.shareOfferFile.mutate({ route, path }, nodePin(nodeId)),
    shareMkdir: (nodeId, route, path) =>
      api.netReach.shareMkdir.mutate({ route, path }, nodePin(nodeId)),
    shareRename: (nodeId, route, from, to) =>
      api.netReach.shareRename.mutate({ route, from, to }, nodePin(nodeId)),
    shareRemove: (nodeId, route, path, recursive) =>
      api.netReach.shareRemove.mutate({ route, path, recursive }, nodePin(nodeId)),
    shareWriteFromTicket: (nodeId, route, path, ticket, mode) =>
      api.netReach.shareWriteFromTicket.mutate({ route, path, ticket, mode }, nodePin(nodeId)),
    shareProbe: (nodeId, route) => api.netReach.shareProbe.mutate({ route }, nodePin(nodeId)),
    sshOfferShell: (nodeId, hostId, target, signIn, size) =>
      api.netReach.sshOfferShell.mutate(
        { hostId, target, signIn, cols: size.cols, rows: size.rows },
        nodePin(nodeId),
      ),
    shareOfferDownloadStream: (nodeId, hostId, route, path) =>
      api.netReach.shareOfferDownloadStream.mutate({ hostId, route, path }, nodePin(nodeId)),
    shareOfferUploadStream: (nodeId, hostId, route, path, mode) =>
      api.netReach.shareOfferUploadStream.mutate({ hostId, route, path, mode }, nodePin(nodeId)),
    nodeOffline: async (nodeId) => {
      try {
        const info = await api.capabilities.getCapability.query({ name: 'net-reach' })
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
