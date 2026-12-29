/**
 * TimelapseEditorScreen — create (`new`) or edit a SCHEDULED TIMELAPSE rule, every field the admin editor has.
 *
 * One pushed screen, so the draft is LOCAL state; Save sends the diff (`timelapseSaveRequest`) and Discard drops it.
 *
 * ## The refusal that matters is the server's
 *
 * A timelapse renders RECORDED footage, so a camera that is not recording can never produce one. The hub
 * refuses that save and NAMES the camera; this screen shows the message verbatim. Guessing the answer
 * client-side would mean a second recording authority.
 */
import React, { useMemo, useState } from 'react'

import { useNcT } from '../use-nc-t.js'
import { ncErrorText, NcTimelapseOpensOnNotKeptError } from '../form/nc-errors.js'
import type { NcViewerTimelapseRule } from '../form/nc-wire.js'
import { saveBlockReason, targetsReadState } from '../form/save-gate.js'
import { targetSaveContext, unlistedTargetNote } from '../form/target-ownership.js'
import {
  timelapseFormProblems,
  type TimelapseFormProblem,
  type TimelapseFormState,
} from '../form/timelapse-form.js'
import {
  isTimelapseFormDirty,
  resolveTimelapseSource,
  timelapseSaveRequest,
} from '../form/timelapse-source.js'
import { PushedFrame } from '../PushedFrame.js'
import { EditorNotice } from './EditorNotice.js'
import { targetOptionOf } from './RuleFormFields.js'
import { useAdminVerdict, useNcTargets } from './editor-data.js'
import { FamilyEditorFrame } from './FamilyEditorFrame.js'
import { PruneBanner } from './PruneBanner.js'
import { useFamilyWrites, useNcTimelapseRules } from './family-data.js'
import { TimelapseFormSections } from './TimelapseFormSections.js'

export interface TimelapseEditorScreenProps {
  /** A rule id, or `new`. */
  readonly ruleId: string
  readonly onClose: () => void
  /** The rule landed: the caller reloads its list. */
  readonly onSaved: () => void
}

export function TimelapseEditorScreen({
  ruleId,
  onClose,
  onSaved,
}: TimelapseEditorScreenProps): React.JSX.Element {
  const t = useNcT()
  const rules = useNcTimelapseRules()
  const source = resolveTimelapseSource(ruleId, rules.data, rules.error !== null)

  if (source.status !== 'ready') {
    const message =
      source.status === 'missing'
        ? t('v2.nc.rules.editor.missing')
        : source.status === 'failed'
          ? t('v2.nc.timelapse.loadError')
          : undefined
    // Never "New timelapse" over a rule that is loading, missing or unreadable.
    return (
      <PushedFrame
        title={t('v2.nc.timelapse.editorTitle')}
        testID="nc-timelapse-editor"
        onClose={onClose}
      >
        <EditorNotice {...(message === undefined ? {} : { message })} />
      </PushedFrame>
    )
  }
  // Keyed on the rule so a list refresh that REPLACES the rule object does not reseed a form being typed into.
  return (
    <TimelapseEditorForm
      key={source.rule?.id ?? 'new'}
      rule={source.rule}
      readOnly={source.readOnly}
      seed={source.seed}
      onClose={onClose}
      onSaved={onSaved}
    />
  )
}

interface TimelapseEditorFormProps {
  readonly rule: NcViewerTimelapseRule | null
  readonly readOnly: boolean
  readonly seed: TimelapseFormState
  readonly onClose: () => void
  readonly onSaved: () => void
}

function TimelapseEditorForm({
  rule: listed,
  readOnly,
  seed,
  onClose,
  onSaved,
}: TimelapseEditorFormProps): React.JSX.Element {
  const t = useNcT()
  const targetsQuery = useNcTargets()
  const writes = useFamilyWrites()
  // Who is saving decides which stored targets survive; while that is unknown, Save waits.
  const verdict = useAdminVerdict()

  // A hub too old for a part of the rule has stored it without that part. A NEW rule then exists: this
  // form edits it from now on, so the next Save is never a second create.
  const [landed, setLanded] = useState<NcViewerTimelapseRule | null>(null)
  const rule = listed ?? landed
  // The list behind the editor does not have what landed yet.
  const leave = landed === null ? onClose : onSaved

  const [form, setForm] = useState<TimelapseFormState>(seed)
  const [showInvalid, setShowInvalid] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)

  const ownTargets = useMemo(() => targetsQuery.data ?? [], [targetsQuery.data])
  const ownTargetIds = useMemo(() => ownTargets.map((target) => target.id), [ownTargets])
  const targetOptions = useMemo(() => ownTargets.map(targetOptionOf), [ownTargets])

  const dirty = !readOnly && isTimelapseFormDirty(form, seed)
  const update = (patch: Partial<TimelapseFormState>): void =>
    setForm((prev) => ({ ...prev, ...patch }))

  const problems = timelapseFormProblems(
    form,
    targetSaveContext(
      verdict,
      targetsQuery.data?.map((tgt) => tgt.id),
      rule?.targets ?? [],
    ),
  )
  // Shown only after a refused Save: a form that is red before it has been filled in teaches the operator
  // to ignore the colour.
  const shows = (problem: TimelapseFormProblem): boolean =>
    showInvalid && problems.includes(problem)
  const blockReason = saveBlockReason(verdict, targetsReadState(targetsQuery))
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
    const request = timelapseSaveRequest(form, rule, { ownTargetIds, isAdmin: verdict === 'admin' })
    if (request.mode === 'unchanged') {
      leave()
      return
    }
    setSaving(true)
    setFailure(null)
    writes.saveTimelapse(request).then(
      () => {
        setSaving(false)
        onSaved()
      },
      (error: unknown) => {
        setSaving(false)
        setFailure(error)
        if (error instanceof NcTimelapseOpensOnNotKeptError)
          setLanded({ ...error.rule, readOnly: false })
      },
    )
  }

  return (
    <FamilyEditorFrame
      title={
        rule !== null
          ? t('v2.nc.timelapse.editTitle', { name: rule.name })
          : t('v2.nc.timelapse.createTitle')
      }
      testID="nc-timelapse-editor"
      readOnly={readOnly}
      dirty={dirty}
      saving={saving}
      isNew={rule === null}
      saveBlock={readOnly ? undefined : blockReason}
      error={ncErrorText(failure, t)}
      notice={
        rule !== null ? (
          <PruneBanner
            kind="timelapse"
            ruleId={rule.id}
            enabled={rule.enabled}
            updatedAt={rule.updatedAt}
          />
        ) : null
      }
      onSave={save}
      onClose={leave}
    >
      <TimelapseFormSections
        form={form}
        update={update}
        shows={shows}
        targets={targetOptions}
        targetsReadState={targetsReadState(targetsQuery)}
        unlisted={unlisted}
        storedNoCaption={rule?.previewText === ''}
      />
    </FamilyEditorFrame>
  )
}
