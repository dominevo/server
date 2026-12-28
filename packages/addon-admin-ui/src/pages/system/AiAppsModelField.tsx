/**
 * AI -> Profiles -> Defaults: the model people's apps are served with (`ai-assist` policy).
 *
 * One more picker of the Defaults card, saved by the card's own Save / Discard. "None" is a real
 * choice: apps are then not served by the hub, there is no fallback to the text default.
 *
 * The picker is drawn only from a policy read that ANSWERED: a pending or failed read draws a
 * placeholder or an error, never an empty picker, because an empty picker reads as "None" and the
 * next Save would write it.
 */
import { modelRefOf } from '@dominevo/types'
import type {
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiAssistPolicyWriteResult,
} from '@dominevo/types'
import type { LinkableInstance } from '@dominevo/ui-library'
import {
  ErrorBox,
  Label,
  Select,
  Skeleton,
  Switch,
  useCapabilityPresence,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  APPS_POLICY_KEY,
  destinationUnknown,
  appsModelLine,
  draftAllowOnline,
  draftModel,
  nextAppsPolicy,
  onlineSwitchLocked,
  onlineSwitchShown,
  verdictInputsKey,
} from './ai-apps-model.helpers'
import type { AppsModelDraft, AppsModelTone } from './ai-apps-model.helpers'
import { profileModel } from './ai-page.helpers'
import { useProviders } from './ai-provider-queries'

const AI_ASSIST_CAPABILITY = 'ai-assist'
const FIELD_ID = 'ai-apps-model'

const TONE_CLASS: Readonly<Record<AppsModelTone, string>> = {
  muted: 'text-foreground-muted',
  warning: 'text-warning',
  danger: 'text-danger',
}

export type AppsModelRead =
  | { readonly state: 'absent' }
  | { readonly state: 'pending' }
  | { readonly state: 'presence-unknown' }
  | { readonly state: 'failed' }
  | { readonly state: 'answered'; readonly view: AiAssistPolicyView }

type AppsModelRefusal = Extract<AiAssistPolicyWriteResult, { status: 'refused' }>['reason']

export interface AppsModelState {
  readonly read: AppsModelRead
  readonly draft: AppsModelDraft
  readonly setDraft: (patch: AppsModelDraft) => void
  /** 1 when a Save would write the policy, else 0. Always 0 without an answered read. */
  readonly pendingCount: number
  readonly saving: boolean
  readonly error: unknown
  /**
   * Why the hub wrote nothing at the last Save, or `null`: a destination that is no longer the one
   * shown (its address or anything else the hub binds the permission to), or a model that cannot
   * serve apps. The policy was read again. Cleared by the next edit.
   */
  readonly refused: AppsModelRefusal | null
  /**
   * Writes the policy when it changed; rejects when the write fails, and the draft stays. A save
   * the hub refuses because the address moved is not a failure: the draft is dropped, so the
   * switch is off again in front of the address the new read shows.
   */
  readonly save: () => Promise<void>
  readonly discard: () => void
}

/**
 * Reads the policy again when what its verdict was computed from changes. The hub computes the
 * verdict per read and announces nothing, and the profiles and providers are edited by other
 * parts of the page (and by anyone else): each of their lists is watched, whoever changed it.
 * The first answer of a list is not a change.
 */
function useVerdictFollows(inputsKey: string | undefined): void {
  const queryClient = useQueryClient()
  const seen = useRef(inputsKey)
  useEffect(() => {
    const previous = seen.current
    seen.current = inputsKey
    if (previous === undefined || inputsKey === undefined || previous === inputsKey) return
    void queryClient.invalidateQueries({ queryKey: APPS_POLICY_KEY })
  }, [inputsKey, queryClient])
}

/**
 * The policy read, the draft over it and its save, for the card that owns the save bar.
 * `profiles` is the profile list as read (`undefined` while it has not answered).
 */
export function useAppsModel(profiles: readonly LinkableInstance[] | undefined): AppsModelState {
  const system = useSystem()
  useVerdictFollows(verdictInputsKey(profiles?.map((p) => [p.id, p.enabled, p.kind, p.formValues])))
  // A profile's address is its provider's: the same list the Providers tab edits.
  useVerdictFollows(verdictInputsKey(useProviders().data))
  const presence = useCapabilityPresence(AI_ASSIST_CAPABILITY)
  const policyQuery = useQuery({
    queryKey: APPS_POLICY_KEY,
    enabled: presence === 'present',
    queryFn: (): Promise<AiAssistPolicyView> => system.trpcClient.aiAssist.getPolicy.query({}),
  })
  const setPolicy = useMutation({
    mutationFn: (policy: AiAssistPolicyWrite) =>
      system.trpcClient.aiAssist.setPolicy.mutate(policy),
  })
  const [draft, setDraftState] = useState<AppsModelDraft>({})
  const [refused, setRefused] = useState<AppsModelRefusal | null>(null)

  const read = ((): AppsModelRead => {
    if (presence === 'absent') return { state: 'absent' }
    if (presence === 'pending') return { state: 'pending' }
    if (presence === 'unknown') return { state: 'presence-unknown' }
    // `status`, not `data`: a refetch that failed keeps the older answer in `data`.
    if (policyQuery.status === 'success') return { state: 'answered', view: policyQuery.data }
    return policyQuery.status === 'error' ? { state: 'failed' } : { state: 'pending' }
  })()
  const next = read.state === 'answered' ? nextAppsPolicy(read.view, draft) : null

  return {
    read,
    draft,
    setDraft: (patch) => {
      setRefused(null)
      setDraftState((prev) => ({ ...prev, ...patch }))
    },
    pendingCount: next === null ? 0 : 1,
    saving: setPolicy.isPending,
    error: setPolicy.error,
    refused,
    save: async () => {
      if (next === null) return
      const result = await setPolicy.mutateAsync(next)
      await policyQuery.refetch()
      setDraftState({})
      setRefused(result.status === 'refused' ? result.reason : null)
    },
    discard: () => {
      setRefused(null)
      setDraftState({})
      setPolicy.reset()
    },
  }
}

interface AiAppsModelFieldProps {
  readonly apps: AppsModelState
  readonly profiles: readonly LinkableInstance[]
}

export function AiAppsModelField({ apps, profiles }: AiAppsModelFieldProps): ReactElement | null {
  const { t } = useTranslation()
  const { read, draft } = apps
  // A hub without the capability has nothing to choose here.
  if (read.state === 'absent') return null
  const label = t('ai.appsModel', 'Model for apps')

  if (read.state !== 'answered') {
    return (
      <div>
        <Label className="mb-1 block">{label}</Label>
        {read.state === 'pending' && (
          <Skeleton className="h-9 w-full" data-testid="ai-apps-model-pending" />
        )}
        {read.state === 'presence-unknown' && (
          <ErrorBox
            message={t(
              'ai.appsPresenceUnknown',
              'Could not check whether this hub serves apps. Reload the page to try again.',
            )}
          />
        )}
        {read.state === 'failed' && (
          <ErrorBox
            message={t(
              'ai.appsReadFailed',
              'Could not read the model for apps, so it cannot be changed here. Reload the page to try again.',
            )}
          />
        )}
      </div>
    )
  }

  const current = draftModel(read.view, draft)
  const chosen = profiles.find((p) => modelRefOf(p.addonId, p.id) === current)
  const line = appsModelLine(read.view, draft)
  const addressMoved = apps.refused === 'destination-changed' || apps.refused === 'online-not-shown'
  const switchLabel = t('ai.appsAllowOnline', 'Allow an online service')
  return (
    <div>
      <Label className="mb-1 block" htmlFor={FIELD_ID}>
        {label}
      </Label>
      <Select
        id={FIELD_ID}
        aria-label={label}
        value={current}
        // Another pick starts without the switch: allowing one online service is not allowing the next.
        onChange={(e) => apps.setDraft({ model: e.target.value, allowOnline: undefined })}
        options={[
          { value: '', label: t('ai.none', 'None') },
          // The stored id always has an option: without one the picker would show "None" for a
          // profile that is gone or not listed yet, and a Save would write that.
          ...(current !== '' && chosen === undefined ? [{ value: current, label: current }] : []),
          ...profiles.map((p) => ({
            value: modelRefOf(p.addonId, p.id),
            label: profileModel(p) === '' ? p.name : `${p.name} · ${profileModel(p)}`,
          })),
        ]}
      />
      {onlineSwitchShown(read.view, draft) && (
        <Switch
          className="mt-2"
          aria-label={switchLabel}
          label={switchLabel}
          checked={draftAllowOnline(read.view, draft)}
          disabled={onlineSwitchLocked(read.view, draft)}
          onCheckedChange={(checked) => apps.setDraft({ allowOnline: checked })}
        />
      )}
      <p className={`mt-1 break-words text-xs ${TONE_CLASS[line.tone]}`}>
        {t(line.key, line.fallback, line.values)}
      </p>
      {/* A destination the hub cannot name has its own line above: it did not "change". */}
      {addressMoved && !destinationUnknown(read.view, draft) && (
        <p className="mt-1 text-xs text-warning" role="status">
          {t(
            'ai.appsAddressChanged',
            "The model's address has changed, so nothing was saved: check where the text goes and save again.",
          )}
        </p>
      )}
      {apps.refused !== null && !addressMoved && (
        <p className="mt-1 text-xs text-warning" role="status">
          {t(
            'ai.appsModelRefused',
            'Nothing was saved: a model of the list is gone or does not answer any more. Choose again.',
          )}
        </p>
      )}
      {apps.error != null && <p className="mt-1 text-xs text-danger">{String(apps.error)}</p>}
    </div>
  )
}
