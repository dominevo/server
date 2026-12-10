import {
  type AddonApi,
  type NetPortProbeResult,
  type NetReachDoneResult,
  type NetReachListResult,
  type NetReachOfferResult,
  type NetReachScanResult,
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
  probePorts(
    nodeId: string,
    address: string,
    ports: readonly number[],
  ): Promise<readonly NetPortProbeResult[]>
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
}

/** The generated client, narrowed — never a hand-written copy of the cap. */
export type NetReachClient = Pick<AddonApi, 'netReach'>

export function createReachPort(api: NetReachClient): ReachPort {
  return {
    probePorts: async (nodeId, address, ports) =>
      (await api.netReach.probePorts.mutate({ address, ports: [...ports] }, nodePin(nodeId)))
        .results,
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
  }
}
