/**
 * Reads of the provider side of the `llm` cap: the built-in catalog (what a provider type is) and
 * the saved providers (the accounts and machines profiles run on).
 */
import type { LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import { useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'

export const PROVIDER_CATALOG_KEY = ['llm', 'listProviderCatalog'] as const
export const PROVIDERS_KEY = ['llm', 'listProviders'] as const

/** The catalog never changes within a hub build, so it is read once. */
export function useProviderCatalog(): UseQueryResult<readonly LlmProviderCatalogEntry[]> {
  const system = useSystem()
  return useQuery({
    queryKey: PROVIDER_CATALOG_KEY,
    staleTime: Infinity,
    queryFn: (): Promise<readonly LlmProviderCatalogEntry[]> =>
      system.trpcClient.llm.listProviderCatalog.query({}),
  })
}

export function useProviders(): UseQueryResult<readonly LlmProvider[]> {
  const system = useSystem()
  return useQuery({
    queryKey: PROVIDERS_KEY,
    queryFn: (): Promise<readonly LlmProvider[]> => system.trpcClient.llm.listProviders.query({}),
  })
}

/** The catalog entry of a provider type, or `undefined` while unknown. */
export function entryOfType(
  catalog: readonly LlmProviderCatalogEntry[] | undefined,
  type: string,
): LlmProviderCatalogEntry | undefined {
  return catalog?.find((e) => e.type === type)
}
