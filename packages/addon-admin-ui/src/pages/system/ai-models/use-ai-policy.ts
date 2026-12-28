/**
 * The hub's assistant policy (`aiAssist.getPolicy` / `setPolicy`): one read and one way to write
 * it, shared by every part of the page that edits a piece of it.
 */
import type {
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiAssistPolicyWriteResult,
  AiModelRef,
} from '@dominevo/types'
import { useCapabilityPresence, useSystem } from '@dominevo/ui-library'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import { APPS_POLICY_KEY, policyWrite } from './policy-write'
import type { PolicyPatch } from './policy-write'

const AI_ASSIST_CAPABILITY = 'ai-assist'

/** `absent`: this hub has no assistant for people, so there is nothing of it to choose. */
export type PolicyRead =
  | { readonly state: 'absent' | 'pending' | 'failed' }
  | { readonly state: 'answered'; readonly view: AiAssistPolicyView }

type PolicyRefusal = Extract<AiAssistPolicyWriteResult, { status: 'refused' }>['reason']

/** `refused` and `failed` wrote nothing, as far as is known. */
export type PolicySave =
  | { readonly status: 'saved' }
  | {
      readonly status: 'refused'
      readonly reason: PolicyRefusal
      readonly models: readonly AiModelRef[]
    }
  | { readonly status: 'failed' }

export interface AiPolicy {
  readonly read: PolicyRead
  readonly saving: boolean
  /** Writes over the read in hand, and reads again whatever the hub answered. */
  readonly save: (patch: PolicyPatch) => Promise<PolicySave>
  readonly refetch: () => void
}

/**
 * Reads the policy again when what its verdict was computed from changes: the hub computes the
 * verdict per read and announces nothing. The first answer is not a change.
 */
function useVerdictFollows(inputsKey: string | undefined): void {
  const queryClient = useQueryClient()
  const seen = useRef(inputsKey)
  useEffect(() => {
    const previous = seen.current
    seen.current = inputsKey ?? previous
    if (previous === undefined || inputsKey === undefined || previous === inputsKey) return
    void queryClient.invalidateQueries({ queryKey: APPS_POLICY_KEY })
  }, [inputsKey, queryClient])
}

export function useAiPolicy(
  profilesKey: string | undefined,
  providersKey: string | undefined,
): AiPolicy {
  const system = useSystem()
  useVerdictFollows(profilesKey)
  useVerdictFollows(providersKey)
  const presence = useCapabilityPresence(AI_ASSIST_CAPABILITY)
  const query = useQuery({
    queryKey: APPS_POLICY_KEY,
    enabled: presence === 'present',
    queryFn: (): Promise<AiAssistPolicyView> => system.trpcClient.aiAssist.getPolicy.query({}),
  })
  const setPolicy = useMutation({
    mutationFn: (policy: AiAssistPolicyWrite) =>
      system.trpcClient.aiAssist.setPolicy.mutate(policy),
  })
  const { refetch } = query
  const { mutateAsync } = setPolicy
  // `status`, not `data`: a refetch that failed keeps the older answer in `data`.
  const view = presence === 'present' && query.status === 'success' ? query.data : undefined

  const save = useCallback(
    async (patch: PolicyPatch): Promise<PolicySave> => {
      if (view === undefined) return { status: 'failed' }
      try {
        const result = await mutateAsync(policyWrite(view, patch))
        await refetch()
        return result
      } catch {
        return { status: 'failed' }
      }
    },
    [mutateAsync, refetch, view],
  )

  const read = ((): PolicyRead => {
    if (view !== undefined) return { state: 'answered', view }
    if (presence === 'absent') return { state: 'absent' }
    if (presence === 'unknown' || query.status === 'error') return { state: 'failed' }
    return { state: 'pending' }
  })()
  return { read, saving: setPolicy.isPending, save, refetch: () => void refetch() }
}
