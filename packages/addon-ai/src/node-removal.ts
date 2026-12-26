/**
 * addon-ai's side of `node-removal-hook` (#265).
 *
 * A provider bound to a node (a `managed-local` runtime or an `apple-foundation` machine) only
 * means something on that node: it cannot be re-pointed (the model file and the platform are the
 * node's), so a forgotten node's providers are REMOVED, and the profiles on them go first - a
 * profile without its provider could never run. Idempotent - a second call finds nothing and
 * answers zero.
 */
import type { INodeRemovalHookProvider, IScopedLogger } from '@dominevo/types'
import type { DefaultGuard } from './default-watch.js'
import { AppleConnectionSchema } from './kinds/provider-config.js'
import type { ProfileStore } from './profile-store.js'
import type { ProviderRecord } from './provider-store.js'

export interface NodeRemovalDeps {
  readonly store: Pick<ProfileStore, 'providers' | 'profileIdsOf' | 'delete'>
  readonly logger: IScopedLogger
  readonly watch: Pick<DefaultGuard, 'changed'>
}

/** The node a provider is bound to; `null` = it runs wherever the endpoint is. */
function boundNodeOf(provider: ProviderRecord): string | null {
  if (provider.kind !== 'managed-local' && provider.kind !== 'apple-foundation') return null
  // Only `nodeId` is read: a provider whose runtime config is otherwise broken must
  // still go when its node is forgotten.
  const parsed = AppleConnectionSchema.safeParse(provider.providerConfig)
  return parsed.success ? parsed.data.nodeId : null
}

export function createNodeRemovalHook(deps: NodeRemovalDeps): INodeRemovalHookProvider {
  return {
    onNodeRemoved: async ({ nodeId }) => {
      let profiles = 0
      let providers = 0
      for (const provider of await deps.store.providers.list()) {
        if (boundNodeOf(provider) !== nodeId) continue
        for (const profileId of await deps.store.profileIdsOf(provider.id)) {
          await deps.store.delete(profileId)
          deps.watch.changed(profileId)
          profiles += 1
          deps.logger.info('removed an LLM profile bound to a forgotten node', {
            meta: { nodeId, profileId, providerId: provider.id, kind: provider.kind },
          })
        }
        await deps.store.providers.delete(provider.id)
        providers += 1
        deps.logger.info('removed an LLM provider bound to a forgotten node', {
          meta: { nodeId, providerId: provider.id, kind: provider.kind },
        })
      }
      return { counts: { 'llm-profiles': profiles, 'llm-providers': providers } }
    },
  }
}
