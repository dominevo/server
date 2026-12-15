/**
 * SummaryEditorScreen — create (`new`) or edit a MULTI-CAMERA DIGEST rule, every field the admin editor has.
 *
 * One rule, N cameras, ONE image per window: a mosaic of the best shot of everything that passed. One
 * pushed screen, so the draft is LOCAL state; Save sends the diff and Discard drops it.
 *
 * ## Two reasons it may not save, and both are SAID
 *
 * The server's per-rule verdict (`readOnly`), and a hub that refuses a digest write at all (`canAuthor`
 * absent — an older hub). Either makes the screen read-only; "new" on such a hub is a notice, never a form
 * whose only feedback would be a 403 taken after it was filled in (`summary-source.ts`).
 */
import React, { useMemo, useState } from 'react'

import { useNcT } from '../use-nc-t.js'
import { ncErrorText } from '../form/nc-errors.js'
import type { NcViewerSummaryRule } from '../form/nc-wire.js'
import { saveBlockReason, targetsReadState } from '../form/save-gate.js'
import {
  summaryFormProblems,
  type SummaryFormProblem,
  type SummaryFormState,
} from '../form/summary-form.js'
import {
  isSummaryFormDirty,
  resolveSummarySource,
  summarySaveRequest,
} from '../form/summary-source.js'
import { targetSaveContext, unlistedTargetNote } from '../form/target-ownership.js'
import { PushedFrame } from '../PushedFrame.js'
import { EditorNotice } from './EditorNotice.js'
import { targetOptionOf } from './RuleFormFields.js'
import { useAdminVerdict, useNcTargets } from './editor-data.js'
import { FamilyEditorFrame } from './FamilyEditorFrame.js'
import { PruneBanner } from './PruneBanner.js'
import { useFamilyWrites, useNcSummaryRules } from './family-data.js'
import { SummaryFormSections } from './SummaryFormSections.js'

export interface SummaryEditorScreenProps {
  /** A rule id, or `new`. */
  readonly ruleId: string
  readonly onClose: () => void
  /** The rule landed: the caller reloads its list. */
  readonly onSaved: () => void
}

export function SummaryEditorScreen({
  ruleId,
  onClose,
  onSaved,
}: SummaryEditorScreenProps): React.JSX.Element {
  const t = useNcT()
  const rules = useNcSummaryRules()
  const source = resolveSummarySource(ruleId, rules.data, rules.error !== null)

  if (source.status !== 'ready') {
    const message =
      source.status === 'missing'
        ? t('v2.nc.rules.editor.missing')
        : source.status === 'failed'
          ? t('v2.nc.summary.loadError')
          : source.status === 'cannot-author'
            ? t('v2.nc.summary.hubTooOld')
            : undefined
    // Never "New summary" over a rule that is loading, missing or unreadable.
    return (
      <PushedFrame
        title={t('v2.nc.summary.editorTitle')}
        testID="nc-summary-editor"
        onClose={onClose}
      >
        <EditorNotice {...(message === undefined ? {} : { message })} />
      </PushedFrame>
    )
  }
  return (
    <SummaryEditorForm
      key={source.rule?.id ?? 'new'}
      rule={source.rule}
      readOnly={source.readOnly}
      seed={source.seed}
      onClose={onClose}
      onSaved={onSaved}
    />
  )
}

interface SummaryEditorFormProps {
  readonly rule: NcViewerSummaryRule | null
  readonly readOnly: boolean
  readonly seed: SummaryFormState
  readonly onClose: () => void
  readonly onSaved: () => void
}

function SummaryEditorForm({
  rule,
  readOnly,
  seed,
  onClose,
  onSaved,
}: SummaryEditorFormProps): React.JSX.Element {
  const t = useNcT()
  const targetsQuery = useNcTargets()
  const writes = useFamilyWrites()
  const verdict = useAdminVerdict()

  const [form, setForm] = useState<SummaryFormState>(seed)
  const [showInvalid, setShowInvalid] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)

  const ownTargets = useMemo(() => targetsQuery.data ?? [], [targetsQuery.data])
  const ownTargetIds = useMemo(() => ownTargets.map((target) => target.id), [ownTargets])
  const targetOptions = useMemo(() => ownTargets.map(targetOptionOf), [ownTargets])

  const dirty = !readOnly && isSummaryFormDirty(form, seed)
  const update = (patch: Partial<SummaryFormState>): void =>
    setForm((prev) => ({ ...prev, ...patch }))

  const problems = summaryFormProblems(
    form,
    targetSaveContext(
      verdict,
      targetsQuery.data?.map((tgt) => tgt.id),
      rule?.targets ?? [],
    ),
  )
  // Shown only after a refused Save: a form that is red before it has been filled in teaches the operator
  // to ignore the colour.
  const shows = (problem: SummaryFormProblem): boolean => showInvalid && problems.includes(problem)
  const blockReason = saveBlockReason(verdict, targetsReadState(targetsQuery, form.targetIds))
  const unlisted =
    rule !== null
      ? unlistedTargetNote(
          rule.targets,
          targetsQuery.data?.map((tgt) => tgt.id),
          verdict,
        )
      : undefined

  const save = (): void => {
    if (problems.length > 0) {
      setShowInvalid(true)
      return
    }
    if (saving || blockReason !== undefined) return
    const request = summarySaveRequest(form, rule, { ownTargetIds, isAdmin: verdict === 'admin' })
    if (request.mode === 'unchanged') {
      onClose()
      return
    }
    setSaving(true)
    setFailure(null)
    writes.saveSummary(request).then(
      () => {
        setSaving(false)
        onSaved()
      },
      (error: unknown) => {
        setSaving(false)
        setFailure(error)
      },
    )
  }

  return (
    <FamilyEditorFrame
      title={
        rule !== null
          ? t('v2.nc.summary.editTitle', { name: rule.name })
          : t('v2.nc.summary.createTitle')
      }
      testID="nc-summary-editor"
      readOnly={readOnly}
      dirty={dirty}
      saving={saving}
      isNew={rule === null}
      saveBlock={readOnly ? undefined : blockReason}
      error={ncErrorText(failure, t)}
      notice={
        rule !== null ? (
          <PruneBanner kind="summary" ruleId={rule.id} enabled={rule.enabled} updatedAt={rule.updatedAt} />
        ) : null
      }
      onSave={save}
      onClose={onClose}
    >
      <SummaryFormSections
        form={form}
        update={update}
        shows={shows}
        targets={targetOptions}
        targetsReadState={targetsReadState(targetsQuery, form.targetIds)}
        bucketsUnavailable={targetsQuery.bucketsFailed}
        unlisted={unlisted}
        storedNoCaption={rule?.captionText === ''}
      />
    </FamilyEditorFrame>
  )
}
