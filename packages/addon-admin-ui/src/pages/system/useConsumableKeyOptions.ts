import { useQueries, useQuery } from '@tanstack/react-query'
import { ConsumablesStatusSchema } from '@dominevo/types'
import { useSystem } from '@dominevo/ui-library'

import { mergeConsumableKeys } from './consumable-key-options'
import type { PickOption } from './notification-rule-pickers'

const CONSUMABLES_CAP = 'consumables'

export interface ConsumableKeyOptions {
  readonly options: readonly PickOption[]
  readonly loading: boolean
  /** A query failed or a slice did not parse: the list is UNKNOWN, not empty (D315). */
  readonly failed: boolean
}

/**
 * The consumable keys a rule may name, as the devices report them
 * (the `consumables` slice): the selected devices', or, with no device chosen,
 * the union over every device that carries the `consumables` cap.
 */
export function useConsumableKeyOptions(
  selectedDeviceIds: readonly number[] | undefined,
  enabled: boolean,
): ConsumableKeyOptions {
  const system = useSystem()
  const picked = selectedDeviceIds !== undefined && selectedDeviceIds.length > 0
  const carriers = useQuery({
    queryKey: [['deviceManager', 'listDeviceIdsByCaps'], { capNames: [CONSUMABLES_CAP] }],
    enabled: enabled && !picked,
    staleTime: 60_000,
    retry: false,
    queryFn: () =>
      system.trpcClient.deviceManager.listDeviceIdsByCaps.query({
        capNames: [CONSUMABLES_CAP],
      }),
  })
  const scope = picked ? selectedDeviceIds : (carriers.data ?? [])
  const statuses = useQueries({
    queries: scope.map((deviceId) => ({
      queryKey: [['deviceState', 'getCapSlice'], { capName: CONSUMABLES_CAP, deviceId }],
      enabled,
      staleTime: 60_000,
      retry: false,
      queryFn: async () => {
        const slice = await system.trpcClient.deviceState.getCapSlice.query({
          deviceId,
          capName: CONSUMABLES_CAP,
        })
        const parsed = ConsumablesStatusSchema.safeParse(slice)
        if (!parsed.success) throw new Error('consumables slice did not parse')
        return parsed.data.items
      },
    })),
  })
  return {
    options: mergeConsumableKeys(statuses.map((q) => q.data)),
    loading: carriers.isLoading || statuses.some((q) => q.isLoading),
    failed: carriers.isError || statuses.some((q) => q.isError),
  }
}
