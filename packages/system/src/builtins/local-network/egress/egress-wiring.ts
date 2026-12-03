import * as os from 'node:os'
import * as path from 'node:path'
import { type AddonContext, nodePin, toNodeId } from '@dominevo/types'
import { EgressRoutesService, type EgressPeers } from './egress-routes.service.js'
import { RouteStore, egressRecordKinds } from './route-store.js'
import { ensureWireproxyBinary } from './wireproxy-binary.js'
import { sweepStaleWireproxyDirs } from './wireproxy-supervisor.js'

/**
 * Build the node's egress service from the addon context: the records store, the pinned binary
 * under `<nodeDataDir>/bin`, config directories under a private tmp root (swept at boot), and the
 * node-pinned calls to the other nodes.
 */
export async function createEgressRoutesService(ctx: AddonContext): Promise<EgressRoutesService> {
  const records = ctx.records
  if (records === undefined) throw new Error('egress routes need ctx.records')
  await records.declare(egressRecordKinds)
  const base = ctx.nodeDataDir ?? ctx.dataDir
  const tmpRoot = path.join(base, 'egress-tmp')
  const logger = ctx.logger
  const swept = await sweepStaleWireproxyDirs(tmpRoot).catch(() => 0)
  if (swept > 0)
    logger.info(
      `egress routes: removed ${swept} stale wireproxy config director${swept === 1 ? 'y' : 'ies'}`,
    )
  const api = ctx.api
  const peers: EgressPeers = {
    listRuntimes: async (nodeId) => {
      if (api === undefined) throw new Error('no ctx.api')
      return api.egressRoutes.listRuntimes.query({}, nodePin(nodeId))
    },
    refresh: async (nodeId) => {
      if (api === undefined) throw new Error('no ctx.api')
      await api.egressRoutes.refreshRoutes.mutate({}, nodePin(nodeId))
    },
  }
  return new EgressRoutesService({
    nodeId: toNodeId(ctx.kernel.localNodeId ?? 'hub'),
    store: RouteStore.of(records),
    peers,
    logger,
    controller: {
      logger,
      tmpRoot,
      epoch: Date.now(),
      executable: async () => ({
        binaryPath: await ensureWireproxyBinary({
          binDir: path.join(base, 'bin'),
          platform: os.platform(),
          arch: os.arch(),
          logger,
        }),
      }),
    },
  })
}
