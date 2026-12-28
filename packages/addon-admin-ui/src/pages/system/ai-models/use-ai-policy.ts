/**
 * The hub's assistant policy (`aiAssist.getPolicy` / `setPolicy`): one read and one way to write
 * it, shared by every part of the page that edits a piece of it.
 */
import type {
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiAssistPolicyWriteResult,
  AiAssistProfileVerdict,
  AiModelRef,
} from '@dominevo/types'
import { useCapabilityPresence, useSystem } from '@dominevo/ui-library'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { APPS_POLICY_KEY, policyWrite } from './policy-write'
import type { PolicyPatch } from './policy-write'
import { viewThatHolds } from './verdict-age'
import type { ReachInputsByModel } from './verdict-age'

const AI_ASSIST_CAPABILITY = 'ai-assist'

/** `absent`: this hub has no assistant for people, so there is nothing of it to choose. */
export type PolicyRead =
  | { readonly state: 'absent' | 'pending' | 'failed' }
  | { readonly state: 'answered'; readonly view: AiAssistPolicyView }

type PolicyRefusal = Extract<AiAssistPolicyWriteResult, { status: 'refused' }>['reason']

/** Everything but `saved` wrote nothing, as far as is known. */
export type PolicySave =
  | { readonly status: 'saved' }
  | {
      readonly status: 'refused'
      readonly reason: PolicyRefusal
      readonly models: readonly AiModelRef[]
    }
  /** Somebody saved meanwhile. `view` is what stands now; `null` = it could not be read again. */
  | { readonly status: 'changed'; readonly view: AiAssistPolicyView | null }
  | { readonly status: 'failed' }

export interface AiPolicy {
  readonly read: PolicyRead
  readonly saving: boolean
  /** Writes over the read in hand, and reads again whatever the hub answered. */
  readonly save: (patch: PolicyPatch) => Promise<PolicySave>
  /** The hub's verdict on one model, asked now; `null` = no answer, or none on it. */
  readonly verdictOf: (ref: AiModelRef) => Promise<AiAssistProfileVerdict | null>
  readonly refetch: () => void
}

/** An answer, with what the models were when it was asked for. */
interface PolicyAnswer {
  readonly view: AiAssistPolicyView
  readonly askedOn: ReachInputsByModel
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
  reachInputs: ReachInputsByModel,
): AiPolicy {
  const system = useSystem()
  const latest = useRef(reachInputs)
  // Before the two below: what they read again is asked on the models of now.
  useEffect(() => {
    latest.current = reachInputs
  }, [reachInputs])
  useVerdictFollows(profilesKey)
  useVerdictFollows(providersKey)
  const presence = useCapabilityPresence(AI_ASSIST_CAPABILITY)
  const query = useQuery({
    queryKey: APPS_POLICY_KEY,
    enabled: presence === 'present',
    queryFn: async (): Promise<PolicyAnswer> => {
      const askedOn = latest.current
      return { askedOn, view: await system.trpcClient.aiAssist.getPolicy.query({}) }
    },
  })
  const setPolicy = useMutation({
    mutationFn: (policy: AiAssistPolicyWrite) =>
      system.trpcClient.aiAssist.setPolicy.mutate(policy),
  })
  const { refetch } = query
  const { mutateAsync } = setPolicy
  // `status`, not `data`: a refetch that failed keeps the older answer in `data`.
  const answer = presence === 'present' && query.status === 'success' ? query.data : undefined
  const view = useMemo(
    () =>
      answer === undefined ? undefined : viewThatHolds(answer.view, answer.askedOn, reachInputs),
    [answer, reachInputs],
  )

  const save = useCallback(
    async (patch: PolicyPatch): Promise<PolicySave> => {
      if (view === undefined) {
        // Nothing to write over. Asked again, so that the next try may find it.
        void refetch()
        return { status: 'failed' }
      }
      try {
        const result = await mutateAsync(policyWrite(view, patch))
        const now = await refetch()
        return result.status === 'refused' && result.reason === 'policy-changed'
          ? { status: 'changed', view: now.status === 'success' ? now.data.view : null }
          : result
      } catch {
        return { status: 'failed' }
      }
    },
    [mutateAsync, refetch, view],
  )

  const verdictOf = useCallback(
    async (ref: AiModelRef): Promise<AiAssistProfileVerdict | null> => {
      const asked = await refetch()
      if (asked.status !== 'success') return null
      return asked.data.view.verdict.profiles.find(({ model }) => model === ref) ?? null
    },
    [refetch],
  )

  const read = ((): PolicyRead => {
    if (view !== undefined) return { state: 'answered', view }
    if (presence === 'absent') return { state: 'absent' }
    if (presence === 'unknown' || query.status === 'error') return { state: 'failed' }
    return { state: 'pending' }
  })()
  return { read, saving: setPolicy.isPending, save, verdictOf, refetch: () => void refetch() }
}
