import type { IIntegrationRegistry } from '@dominevo/types'

export type IntegrationLookup = Pick<IIntegrationRegistry, 'getIntegration'>

/**
 * Map an integrations row id to the addon that owns it.
 *
 * The registry is read PER CALL, never captured: the tRPC router is built in
 * `beforeAddonBoot`, while the integration registry is wired asynchronously
 * later (`wireHubMainOrphanRecords`). A registry captured at build time was
 * `null` for the life of the process, so every `deviceAdoption.*` call that
 * named only an `integrationId` answered "unknown integrationId" (planning#1083).
 */
export function createIntegrationAddonResolver(
  getRegistry: () => IntegrationLookup | null,
): (integrationId: string) => Promise<string | null> {
  return async (integrationId) => {
    const registry = getRegistry()
    if (registry === null) return null
    const row = await registry.getIntegration(integrationId)
    return row?.addonId ?? null
  }
}
