/**
 * The notification centre's side of `node-removal-hook` (#265): a forgotten
 * node can never send the closing event of a state it opened (a crash loop, an
 * inference outage, an update available), so every open system state naming it
 * is closed by the tombstone. Idempotent; the hub is never forgotten.
 */
import type { INodeRemovalHookProvider, IScopedLogger } from '@dominevo/types'

const HUB_NODE_ID = 'hub'

export interface NcNodeRemovalDeps {
  /** Closes every open system state of the node; answers how many it closed. */
  readonly closeNodeState: (nodeId: string) => number
  readonly logger: IScopedLogger
}

export function createNcNodeRemovalHook(deps: NcNodeRemovalDeps): INodeRemovalHookProvider {
  return {
    onNodeRemoved: async ({ nodeId }) => {
      if (nodeId === HUB_NODE_ID) {
        deps.logger.warn('refused to close the system states of the hub', { tags: { nodeId } })
        return { counts: { 'nc-system-state': 0 } }
      }
      const closed = deps.closeNodeState(nodeId)
      if (closed > 0) {
        deps.logger.info('closed the open system states of a forgotten node', {
          tags: { nodeId },
          meta: { closed },
        })
      }
      return { counts: { 'nc-system-state': closed } }
    },
  }
}
