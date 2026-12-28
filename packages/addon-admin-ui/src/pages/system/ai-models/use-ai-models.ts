/** The models of the page: the records, their providers and the hub's verdict, as one list. */
import type { AiModelRef } from '@dominevo/types'
import { modelRefOf } from '@dominevo/types'
import { CAP_INSTANCES_QUERY_KEY } from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import type { InstanceRow } from '../../../components/instances/instances-model'
import {
  HOLDER_QUERY_KEY,
  useInstancesData,
} from '../../../components/instances/use-instances-data'
import type { InstancesData } from '../../../components/instances/use-instances-data'
import { PROVIDERS_KEY, useProviderCatalog, useProviders } from '../ai-provider-queries'
import { modelsOf } from './model-facts'
import type { AiModel } from './model-facts'
import { verdictInputsKey } from './policy-write'
import { useAiPolicy } from './use-ai-policy'
import type { AiPolicy } from './use-ai-policy'
import { reachInputsOf } from './verdict-age'

export const LLM_CAPABILITY = 'llm'

/** Refreshes the records and their providers, after a write the hub does not announce. */
export function useRefreshModels(): () => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [HOLDER_QUERY_KEY] }),
      queryClient.invalidateQueries({ queryKey: [CAP_INSTANCES_QUERY_KEY] }),
      // Whether an account is online, and what it rests on, follows the models it serves.
      queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY }),
    ])
  }, [queryClient])
}

export interface AiModelsData {
  /** `ready` only when the records were read: an empty list is then no model, not no answer. */
  readonly state: InstancesData['state']
  readonly error: string | null
  readonly models: readonly AiModel[]
  readonly policy: AiPolicy
  readonly holders: InstancesData['holders']
  readonly refetch: () => void
}

export function useAiModels(): AiModelsData {
  const { state, error, rows, holders, refetch } = useInstancesData(LLM_CAPABILITY)
  const providers = useProviders().data
  const catalog = useProviderCatalog().data
  const values = useMemo(
    () =>
      new Map<AiModelRef, Readonly<Record<string, unknown>>>(
        holders.flatMap(({ addonId, instances }) =>
          instances.map(({ id, formValues }) => [modelRefOf(addonId, id), formValues] as const),
        ),
      ),
    [holders],
  )
  const records = useMemo(
    () => rows.flatMap((row): readonly InstanceRow[] => (row.kind === 'instance' ? [row] : [])),
    [rows],
  )
  const reachInputs = useMemo(() => reachInputsOf(values, providers), [values, providers])
  const policy = useAiPolicy(
    verdictInputsKey(
      state === 'ready' ? records.map((r) => [r.key, r.enabled, values.get(r.key)]) : undefined,
    ),
    // A model's address is its provider's: the same list the Providers tab edits.
    verdictInputsKey(providers),
    reachInputs,
  )
  const view = policy.read.state === 'answered' ? policy.read.view : undefined
  const models = useMemo(
    () => modelsOf({ rows: records, values, providers, catalog, policy: view }),
    [records, values, providers, catalog, view],
  )
  return { state, error, models, policy, holders, refetch }
}
