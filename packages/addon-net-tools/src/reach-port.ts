import {
  type AddonApi,
  type IScopedLogger,
  type NetReachDoneResult,
  type NetReachListResult,
  type NetReachOfferResult,
  type NetReachScanResult,
  type NetReachShellOfferResult,
  type NetReachStreamOfferResult,
  type NetReachSignIn,
  type NetReachSshTarget,
  type NetReachWrittenResult,
  type PeerBytesTicket,
  nodePin,
} from '@dominevo/types'

/**
 * The hub's door to one node's connector. Every method names the node the
 * connection must ORIGINATE on; the pin is transport-level (`nodePin`).
 */
export interface ReachPort {
  scanSshHostKey(nodeId: string, address: string, port: number): Promise<NetReachScanResult>
  sftpList(
    nodeId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    path: string,
  ): Promise<NetReachListResult>
  sftpOfferFile(
    nodeId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    path: string,
  ): Promise<NetReachOfferResult>
  sftpRename(
    nodeId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    from: string,
    to: string,
  ): Promise<NetReachDoneResult>
  sftpRemove(
    nodeId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    path: string,
  ): Promise<NetReachDoneResult>
  sftpWriteFromTicket(
    nodeId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    path: string,
    ticket: PeerBytesTicket,
  ): Promise<NetReachWrittenResult>
  /** The node opens the shell and offers it as a node stream (planning#1168). */
  sshOfferShell(
    nodeId: string,
    hostId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    size: { readonly cols: number; readonly rows: number },
  ): Promise<NetReachShellOfferResult>
  sftpOfferDownloadStream(
    nodeId: string,
    hostId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    path: string,
  ): Promise<NetReachStreamOfferResult>
  sftpOfferUploadStream(
    nodeId: string,
    hostId: string,
    target: NetReachSshTarget,
    signIn: NetReachSignIn,
    path: string,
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
    sftpList: (nodeId, target, signIn, path) =>
      api.netReach.sftpList.mutate({ target, signIn, path }, nodePin(nodeId)),
    sftpOfferFile: (nodeId, target, signIn, path) =>
      api.netReach.sftpOfferFile.mutate({ target, signIn, path }, nodePin(nodeId)),
    sftpRename: (nodeId, target, signIn, from, to) =>
      api.netReach.sftpRename.mutate({ target, signIn, from, to }, nodePin(nodeId)),
    sftpRemove: (nodeId, target, signIn, path) =>
      api.netReach.sftpRemove.mutate({ target, signIn, path }, nodePin(nodeId)),
    sftpWriteFromTicket: (nodeId, target, signIn, path, ticket) =>
      api.netReach.sftpWriteFromTicket.mutate({ target, signIn, path, ticket }, nodePin(nodeId)),
    sshOfferShell: (nodeId, hostId, target, signIn, size) =>
      api.netReach.sshOfferShell.mutate(
        { hostId, target, signIn, cols: size.cols, rows: size.rows },
        nodePin(nodeId),
      ),
    sftpOfferDownloadStream: (nodeId, hostId, target, signIn, path) =>
      api.netReach.sftpOfferDownloadStream.mutate(
        { hostId, target, signIn, path },
        nodePin(nodeId),
      ),
    sftpOfferUploadStream: (nodeId, hostId, target, signIn, path) =>
      api.netReach.sftpOfferUploadStream.mutate({ hostId, target, signIn, path }, nodePin(nodeId)),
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
