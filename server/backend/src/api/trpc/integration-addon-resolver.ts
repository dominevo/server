import { TRPCError } from '@trpc/server'
import type { IIntegrationRegistry } from '@dominevo/types'

export type IntegrationLookup = Pick<IIntegrationRegistry, 'getIntegration'>

export interface IntegrationRegistrySource {
  getIntegrationRegistry(): IntegrationLookup | null
  getIntegrationRegistryUnavailableReason(): string | null
}

/**
 * Map an integrations row id to the addon that owns it.
 *
 * The registry is read PER CALL, never captured: the tRPC router is built in
 * `beforeAddonBoot`, while the integration registry is wired asynchronously
 * later (`wireHubMainOrphanRecords`). A registry captured at build time was
 * `null` for the life of the process, so every `deviceAdoption.*` call that
 * named only an `integrationId` answered "unknown integrationId" (planning#1083).
 * While the registry is not wired the call is refused with the reason, which is
 * not the same answer as an id the registry does not know.
 */
export function createIntegrationAddonResolver(
  source: IntegrationRegistrySource,
): (integrationId: string) => Promise<string | null> {
  return async (integrationId) => {
    const registry = source.getIntegrationRegistry()
    if (registry === null) {
      const reason = source.getIntegrationRegistryUnavailableReason() ?? 'it is not wired yet'
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `The integration registry is unavailable (${reason}): cannot resolve integration "${integrationId}" — retry shortly or pass addonId explicitly.`,
      })
    }
    const row = await registry.getIntegration(integrationId)
    return row?.addonId ?? null
  }
}
