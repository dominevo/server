/**
 * use-rule-draft — the rule being edited, as local state.
 *
 * The viewer holds the draft in a store shared by route screens. The plugin has no routes: the editor
 * screen owns ONE draft, its sections are pages inside the same screen, and the draft lives in this
 * hook's state. Every decision that matters (what a save sends, what it clears, how a failed create is
 * recovered) is the viewer's pure code (`rule-draft-source.ts`, `rule-editor.ts`); this file only wires it.
 *
 * Nothing is written until Save: a section edits the draft through `patch`, Discard drops it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import type { NcRuleKind } from '@dominevo/types'
import {
  NcRuleResultSchema,
  NcSuccessResultSchema,
  type NcAiProfile,
  type NcRule,
  type NcTargetOverrides,
  type NcRuleAi,
  type NcRuleClearableKey,
  type NcRuleInput,
  type NcViewerRule,
} from '../form/nc-wire.js'
import { callNcAction } from '../nc-api.js'
import { useNcT } from '../use-nc-t.js'
import { isRuleFormValid, type NcRuleFormState } from '../form/rule-editor.js'
import {
  emptyRuleAiForm,
  ruleAiApplies,
  ruleAiFormToInput,
  ruleAiShapeForForm,
  ruleAiTargetWordDefault,
  ruleAiToForm,
  ruleAiUnchanged,
  type NcRuleAiFormState,
  type NcRuleAiShape,
  type NcRuleAiWordDefault,
} from '../form/rule-ai-form.js'
import { saveBlockReason, targetsReadState, type SaveBlockReason } from '../form/save-gate.js'
import { targetSaveContext } from '../form/target-ownership.js'
import {
  assertClearsLanded,
  assertOpensOnLanded,
  assertSummaryDeliveryLanded,
  ncErrorKey,
} from '../form/nc-errors.js'
import { adoptDraftRule, type NcRuleDraft } from '../form/rule-draft.js'
import {
  executeRuleSave,
  resolveDraftSource,
  ruleSaveRequest,
  type RuleDraftParams,
  type RuleSaveRequest,
} from '../form/rule-draft-source.js'
import {
  useAdminVerdict,
  useNcAiProfiles,
  useNcConditionCatalog,
  useNcHubKeepsSummary,
  useNcRuleAiSections,
  useNcRuleList,
  useNcTargetKinds,
  useNcTargets,
} from './editor-data.js'

export interface UseRuleDraft {
  readonly status: 'loading' | 'failed' | 'missing' | 'ready'
  readonly draft?: NcRuleDraft
  /** The rule's kind: fixed for the life of the draft. */
  readonly kind?: NcRuleKind
  /** The stored rule, `null` for a new one. */
  readonly rule: NcViewerRule | null
  /** Shown, never saved: the server said the caller cannot edit this rule, or its kind cannot be edited (`mixed`). */
  readonly readOnly: boolean
  readonly patch: (p: Partial<NcRuleFormState>) => void
  /** Resolves once the rule (and its AI section) LANDED; rejects with the draft intact. */
  readonly save: () => Promise<void>
  readonly discard: () => void
  readonly saving: boolean
  readonly error: string | null
  readonly valid: boolean
  /** Why Save may not run yet (`save-gate.ts`); `undefined` = it may. */
  readonly saveBlock: SaveBlockReason | undefined
  /** Re-read the rules list (after a save or a discard the caller's list is stale). */
  readonly reloadRules: () => void
  readonly ai: RuleAiState
  /** Per-notifier overrides: the draft's, else the stored rule's. */
  readonly overrides: NcTargetOverrides
  readonly setOverrides: (next: NcTargetOverrides) => void
}

export interface RuleAiState {
  readonly applies: boolean
  readonly form: NcRuleAiFormState
  readonly stored: NcRuleAi | undefined
  readonly shape: NcRuleAiShape
  readonly wordDefault: NcRuleAiWordDefault
  readonly profiles: readonly NcAiProfile[]
  readonly profilesUnavailable: boolean
  readonly onChange: (patch: Partial<NcRuleAiFormState>) => void
}

interface Adoption {
  readonly rule: NcViewerRule
  readonly at: number
  readonly seen: boolean
}

/** The text an editor shows for a failed request: an app error translated, a hub refusal verbatim. */
function errorMessage(error: unknown, translate: (key: string) => string): string | null {
  if (error === null || error === undefined) return null
  const key = ncErrorKey(error)
  if (key !== undefined) return translate(key)
  return error instanceof Error ? error.message : String(error)
}

const NO_OVERRIDES: NcTargetOverrides = {}

/**
 * The save request with the per-notifier overrides: the own notifiers take the draft's entries, every other
 * stored entry rides through. An update sends the whole map (the hub replaces it) once the draft touched it.
 */
function withOverrides(
  request: RuleSaveRequest,
  edited: NcTargetOverrides | undefined,
  rule: NcViewerRule | null,
  ownIds: readonly string[],
): RuleSaveRequest {
  if (edited === undefined) return request
  const merged: Record<string, NcTargetOverrides[string]> = {}
  for (const [id, value] of Object.entries(rule?.targetOverrides ?? {}))
    if (!ownIds.includes(id)) merged[id] = value
  for (const id of ownIds) {
    const own = edited[id]
    if (own !== undefined && Object.keys(own).length > 0) merged[id] = own
  }
  if (request.mode === 'create') {
    return Object.keys(merged).length === 0
      ? request
      : { ...request, input: { ...request.input, targetOverrides: merged } }
  }
  return { ...request, patch: { ...request.patch, targetOverrides: merged } }
}

export function useRuleDraft(params: RuleDraftParams): UseRuleDraft {
  const t = useNcT()
  const client = useCapClient()
  const rulesRead = useNcRuleList()
  const targetsQuery = useNcTargets()
  const catalogQuery = useNcConditionCatalog()
  const hubKeepsSummary = useNcHubKeepsSummary()
  const aiSectionsRead = useNcRuleAiSections()
  const aiProfilesQuery = useNcAiProfiles()
  const targetKindsQuery = useNcTargetKinds()
  const verdict = useAdminVerdict()
  const isAdmin = verdict === 'admin'

  const [routeId, setRouteId] = useState(params.id)
  const [adoption, setAdoption] = useState<Adoption | undefined>(undefined)
  const [draft, setDraft] = useState<NcRuleDraft | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)

  // A list fetched AFTER the adoption that lacks the rule is an answer, not a list that has not caught up.
  const rulesAt = useMemo(() => Date.now(), [rulesRead.data])
  const source = useMemo(
    () =>
      resolveDraftSource(
        { id: routeId, kind: params.kind },
        rulesRead.data,
        rulesRead.error !== null && rulesRead.data === undefined,
        adoption,
        rulesAt,
      ),
    [routeId, params.kind, rulesRead.data, rulesRead.error, adoption, rulesAt],
  )

  const adoptedId = adoption !== undefined && !adoption.seen ? adoption.rule.id : undefined
  const listed = adoptedId !== undefined && (rulesRead.data ?? []).some((r) => r.id === adoptedId)
  useEffect(() => {
    if (listed) setAdoption((a) => (a === undefined ? a : { ...a, seen: true }))
  }, [listed])

  // Open once per key: a refetch of the list never reseeds an open draft.
  const seed = source.status === 'ready' ? source.draft : undefined
  const seedKey = seed?.key
  useEffect(() => {
    if (seed !== undefined)
      setDraft((current) => (current !== undefined && current.key === seed.key ? current : seed))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the draft, not by every refetch of the list
  }, [seedKey])

  const patch = useCallback((p: Partial<NcRuleFormState>): void => {
    setDraft((current) =>
      current === undefined ? current : { ...current, form: { ...current.form, ...p } },
    )
  }, [])
  const discard = useCallback((): void => {
    setDraft(undefined)
  }, [])

  const rule = source.status === 'ready' ? source.rule : null
  const readOnly = source.status === 'ready' && source.readOnly
  const ownTargetIds = useMemo(
    () => (targetsQuery.data ?? []).map((tgt) => tgt.id),
    [targetsQuery.data],
  )
  const catalog = useMemo(() => catalogQuery.data ?? [], [catalogQuery.data])
  // A save while the role or the caller's own targets are unanswered is refused, never guessed.
  const saveBlock = saveBlockReason(verdict, targetsReadState(targetsQuery))
  const targetContext = useMemo(
    () =>
      targetSaveContext(
        verdict,
        targetsQuery.data?.map((tgt) => tgt.id),
        rule?.targets ?? [],
      ),
    [verdict, targetsQuery.data, rule],
  )
  const valid =
    draft !== undefined && isRuleFormValid(draft.form, { isAdmin, targets: targetContext })

  // ── the AI section ──
  const aiStored = draft?.ruleId ? aiSectionsRead.data?.get(draft.ruleId) : undefined
  const aiForm = draft?.ai ?? (aiSectionsRead.data ? ruleAiToForm(aiStored) : emptyRuleAiForm())
  const aiKind = draft?.kind ?? 'detection'
  const aiDelivery = draft?.form.delivery ?? 'immediate'
  const aiShape = ruleAiShapeForForm(aiKind, aiDelivery)
  const aiWordDefault = ruleAiTargetWordDefault(
    draft?.form.targetIds ?? [],
    targetsQuery.data ?? [],
    targetKindsQuery.data ?? [],
  )
  const aiApplies = draft !== undefined && ruleAiApplies(aiKind)
  const onAiChange = useCallback(
    (change: Partial<NcRuleAiFormState>): void => {
      setDraft((current) =>
        current === undefined ? current : { ...current, ai: { ...aiForm, ...change } },
      )
    },
    [aiForm],
  )
  const ai: RuleAiState = {
    applies: aiApplies,
    form: aiForm,
    stored: aiStored,
    shape: aiShape,
    wordDefault: aiWordDefault,
    profiles: aiProfilesQuery.data ?? [],
    profilesUnavailable: aiProfilesQuery.isError,
    onChange: onAiChange,
  }

  const overrides = draft?.overrides ?? rule?.targetOverrides ?? NO_OVERRIDES
  const setOverrides = useCallback((next: NcTargetOverrides): void => {
    setDraft((current) => (current === undefined ? current : { ...current, overrides: next }))
  }, [])

  const create = useCallback(
    async (input: NcRuleInput): Promise<NcRule> => {
      const { rule: created } = await callNcAction(
        client,
        'nc.createRule',
        { rule: input },
        NcRuleResultSchema,
      )
      // A hub older than D647 stores a summary rule as INSTANT and says success.
      assertSummaryDeliveryLanded(input, created)
      assertOpensOnLanded(input, created)
      return created
    },
    [client],
  )
  const update = useCallback(
    async (vars: {
      readonly ruleId: string
      readonly patch: NcRuleInput
      readonly clear: readonly NcRuleClearableKey[]
    }): Promise<NcRule> => {
      // `clear` rides only when it names something, so a save that clears nothing keeps the old wire shape.
      const { rule: saved } = await callNcAction(
        client,
        'nc.updateRule',
        {
          ruleId: vars.ruleId,
          patch: vars.patch,
          ...(vars.clear.length > 0 ? { clear: [...vars.clear] } : {}),
        },
        NcRuleResultSchema,
      )
      // A hub that ignored `clear` answers success with the field still set.
      assertClearsLanded(saved, vars.clear)
      assertSummaryDeliveryLanded(vars.patch, saved)
      assertOpensOnLanded(vars.patch, saved)
      return saved
    },
    [client],
  )

  const reloadRules = rulesRead.reload
  const save = useCallback(async (): Promise<void> => {
    if (draft === undefined || readOnly) throw new Error('rule is not editable here')
    if (saveBlock !== undefined) throw new Error(`save blocked: ${saveBlock}`)
    if (!valid) {
      setDraft((current) => (current === undefined ? current : { ...current, saveAttempted: true }))
      throw new Error('rule form is incomplete')
    }
    const base = ruleSaveRequest(draft.form, rule, {
      ownTargetIds,
      catalog,
      isAdmin,
      hubKeepsSummary,
    })
    const request = withOverrides(base, draft.overrides, rule, ownTargetIds)
    const draftKeyValue = draft.key
    setSaving(true)
    setFailure(null)
    try {
      await executeRuleSave(request, {
        create,
        update,
        applyAi: async (ruleId) => {
          if (!ai.applies) return
          const next = ruleAiFormToInput(ai.form, ai.shape, ai.wordDefault.words)
          if (ruleAiUnchanged(next, ai.stored)) return
          await callNcAction(client, 'nc.setRuleAi', { ruleId, ai: next }, NcSuccessResultSchema)
        },
        // The draft moves under the created rule's key: the next Save is an update of it.
        adopt: (created, noticeKey) => {
          const moved = adoptDraftRule(
            { [draftKeyValue]: draft },
            draftKeyValue,
            { ...created, readOnly: false },
            noticeKey,
            Date.now(),
          )
          const next = moved[created.id]
          setAdoption({ rule: { ...created, readOnly: false }, at: Date.now(), seen: false })
          setRouteId(created.id)
          setDraft(next)
        },
      })
      discard()
    } catch (error) {
      setFailure(error)
      throw error
    } finally {
      setSaving(false)
      reloadRules()
      aiSectionsRead.reload()
    }
  }, [
    draft,
    readOnly,
    saveBlock,
    valid,
    rule,
    ownTargetIds,
    catalog,
    isAdmin,
    hubKeepsSummary,
    create,
    update,
    ai,
    client,
    discard,
    reloadRules,
    aiSectionsRead,
  ])

  const status =
    source.status === 'missing' || source.status === 'failed'
      ? source.status
      : source.status === 'ready' && draft !== undefined
        ? 'ready'
        : 'loading'

  return {
    status,
    draft,
    kind: source.status === 'ready' ? source.kind : undefined,
    rule,
    readOnly,
    patch,
    save,
    discard,
    saving,
    // The adoption notice rides the draft: the screen that raised it is replaced.
    error: errorMessage(failure, t) ?? (draft?.notice !== undefined ? t(draft.notice) : null),
    valid,
    saveBlock,
    reloadRules,
    ai,
    overrides,
    setOverrides,
  }
}
