/**
 * The queries behind the instances table, all derived from capabilities: the
 * providers of the function cap, the providers that hold `integration-instances` records, and
 * for each provider that is both, its description and its records. One query per provider, by
 * `addonId` — a record carries no addon id, so a fan-out without one could not route an action.
 */
import {
  ADDONS_LIST_PATH,
  CAPABILITY_PROVIDER_EVENTS,
  INSTANCE_LIST_EVENTS,
  LIST_CAPABILITY_PROVIDERS_PATH,
  useAddonsList,
  useAddonsListCapabilityProviders,
  useEventInvalidation,
  useSystem,
} from '@dominevo/ui-library'
import { useQueries } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import {
  addonDescriptions,
  providerNamesByAddon,
  deriveState,
  type FunctionProvider,
  type HolderData,
  notRunningAddons,
  type PanelRow,
  type PanelState,
  sectionHolders,
  sectionRows,
} from './instances-model'

const POLL_INTERVAL_MS = 5_000
const HOLDER_CAP = 'integration-instances'

export const HOLDER_QUERY_KEY = 'provider-instances-holder'

export interface InstancesData {
  readonly state: PanelState
  readonly error: string | null
  readonly functionProviders: readonly FunctionProvider[]
  readonly rows: readonly PanelRow[]
  readonly holders: readonly HolderData[]
  readonly displayNames: ReadonlyMap<string, string>
  readonly descriptions: ReadonlyMap<string, string>
  readonly refetch: () => void
}

export function useInstancesData(functionCap: string): InstancesData {
  const system = useSystem()
  const functionQuery = useAddonsListCapabilityProviders(
    { capName: functionCap },
    { refetchInterval: POLL_INTERVAL_MS },
  )
  const holdersQuery = useAddonsListCapabilityProviders(
    { capName: HOLDER_CAP },
    { refetchInterval: POLL_INTERVAL_MS },
  )
  const addonsQuery = useAddonsList(undefined, { refetchInterval: POLL_INTERVAL_MS })
  // Who provides the capability, and the addon list behind the names: the poll
  // stays (a capability registering with the hub announces nothing on the bus),
  // the events only make it faster.
  useEventInvalidation(LIST_CAPABILITY_PROVIDERS_PATH, CAPABILITY_PROVIDER_EVENTS, {
    initial: false,
  })
  useEventInvalidation(ADDONS_LIST_PATH, CAPABILITY_PROVIDER_EVENTS, {
    initial: false,
  })
  // The per-holder instance lists below keep their poll (an instance's
  // `status` follows the addon's probes, which announce nothing); an announced
  // create / delete / update / switch is shown at once.
  useEventInvalidation([HOLDER_QUERY_KEY], INSTANCE_LIST_EVENTS, {
    initial: false,
    keyShape: 'raw',
  })

  const functionProviders = useMemo<readonly FunctionProvider[]>(
    () =>
      (functionQuery.data ?? []).map((p) => ({
        addonId: p.addonId,
        isActive: p.isActive,
      })),
    [functionQuery.data],
  )
  const holderIds = useMemo<readonly string[]>(() => {
    const holding = new Set((holdersQuery.data ?? []).map((p) => p.addonId))
    return functionProviders.map((p) => p.addonId).filter((id) => holding.has(id))
  }, [functionProviders, holdersQuery.data])

  const holderQueries = useQueries({
    queries: holderIds.map((addonId) => ({
      queryKey: [HOLDER_QUERY_KEY, addonId],
      refetchInterval: POLL_INTERVAL_MS,
      queryFn: async (): Promise<HolderData> => {
        const client = system.trpcClient.integrationInstances
        const [description, instances] = await Promise.all([
          client.describe.query({ addonId }),
          client.listInstances.query({ addonId }),
        ])
        return { addonId, description, instances }
      },
    })),
  })

  const state = deriveState([functionQuery, holdersQuery, ...holderQueries])

  // A page section is a filter on `kinds[].functionCap` (D1013): the holder as THIS section sees it.
  const answered = useMemo<readonly HolderData[]>(
    () => holderQueries.flatMap((q) => (q.data === undefined ? [] : [q.data])),
    [holderQueries],
  )
  const holders = useMemo<readonly HolderData[]>(
    () => sectionHolders(answered, functionCap),
    [answered, functionCap],
  )
  const displayNames = useMemo(
    () => providerNamesByAddon(addonsQuery.data ?? []),
    [addonsQuery.data],
  )
  const descriptions = useMemo(() => addonDescriptions(addonsQuery.data ?? []), [addonsQuery.data])

  // Only an ANSWERED `addons.list` says an addon is down; while it is pending nothing is claimed.
  const notRunning = useMemo(() => notRunningAddons(addonsQuery.data ?? []), [addonsQuery.data])

  const rows = useMemo<readonly PanelRow[]>(
    () =>
      sectionRows({
        functionProviders,
        answered,
        functionCap,
        displayNames,
        descriptions,
        notRunning,
      }),
    [functionProviders, answered, functionCap, displayNames, descriptions, notRunning],
  )

  const firstError =
    functionQuery.error ?? holdersQuery.error ?? holderQueries.find((q) => q.error)?.error ?? null

  const refetch = useCallback((): void => {
    void functionQuery.refetch()
    void holdersQuery.refetch()
    for (const q of holderQueries) void q.refetch()
  }, [functionQuery, holdersQuery, holderQueries])

  return {
    state,
    error: firstError === null ? null : firstError.message,
    functionProviders,
    rows,
    holders,
    displayNames,
    descriptions,
    refetch,
  }
}
