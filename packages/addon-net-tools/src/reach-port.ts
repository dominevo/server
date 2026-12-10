import {
  type AddonApi,
  type NetPortProbeResult,
  type NetReachListResult,
  type NetReachOfferResult,
  type NetReachScanResult,
  type NetReachSignIn,
  type NetReachSshTarget,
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
  }
}
