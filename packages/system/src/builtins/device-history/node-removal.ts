/**
 * device-history's side of `node-removal-hook` (#265): forgetting a node purges
 * the series whose subject is that node, through the purge path a deleted
 * device uses. The hub is never forgotten, so its series are never touched.
 * Idempotent: a node with nothing left answers zero.
 */
import type { INodeRemovalHookProvider, IScopedLogger } from '@dominevo/types'

const HUB_NODE_ID = 'hub'

export interface NodeRemovalDeps {
  readonly removeNode: (nodeId: string) => Promise<{ readonly series: number }>
  readonly logger: IScopedLogger
}

export function createNodeRemovalHook(deps: NodeRemovalDeps): INodeRemovalHookProvider {
  return {
    onNodeRemoved: async ({ nodeId, removedAt }) => {
      if (nodeId === HUB_NODE_ID) {
        deps.logger.warn('refused to purge the history of the hub', { tags: { nodeId } })
        return { counts: { series: 0 } }
      }
      const { series } = await deps.removeNode(nodeId)
      if (series > 0) {
        deps.logger.info('device-history: removed the history of a forgotten node', {
          tags: { nodeId },
          meta: { series, removedAt },
        })
      }
      return { counts: { series } }
    },
  }
}
