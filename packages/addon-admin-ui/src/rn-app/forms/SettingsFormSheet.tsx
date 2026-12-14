/**
 * SettingsFormSheet — a settings form in one sheet, for a create and for an edit. The shared
 * settings-form engine plans the form, holds the draft, validates it and writes it
 * (`useSettingsForm`); the kit's `FormSheet` draws it. This file is the seam: a kit field holds
 * text, the engine holds values, and nothing reaches the hub before Save. Cancel drops the draft.
 *
 * A secret is a `SecretField`: set or not set, replace, remove, never the stored value. A field the
 * form or the caller's role makes read-only is shown as a line of text; a setting the sheet cannot
 * draw is named by the caller's note, never silently dropped.
 */
import React, { useMemo, useRef, useState } from 'react'
import {
  FormSheet,
  useKitIsAdmin,
  useNotice,
  type FormFieldSpec,
  type SecretChange,
} from '@dominevo/viewer-kit'
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import {
  blocksSave,
  fieldLabels,
  useSettingsForm,
  validateField,
  validateKeys,
  type SettingsWriter,
} from '@dominevo/ui-library/headless'
import type { Translate } from '../i18n/index.js'
import { useAdminT } from '../shared/use-admin-t.js'
import { secretIsSet, type FormValues } from './form-schema.js'
import {
  BOOLEAN_ON,
  NATIVE_FIELD_WIDGETS,
  secretValue,
  textOf,
  textProblem,
  valueOf,
} from './native-fields.js'
import {
  changedOnly,
  deferAll,
  isInputField,
  ruleWording,
  sheetPlan,
  shownValues,
  writeReasons,
  type InputField,
  type SheetField,
} from './sheet-model.js'
import { useCapExecutor } from './use-cap-executor.js'

/** An edit writes through the engine; the sheet closes once the hub took everything. */
export interface SheetEdit {
  readonly kind: 'edit'
  readonly writer: SettingsWriter
  /** The title of the notice a refused Save raises. */
  readonly failedTitle: string
  /** Called after a Save the hub accepted, to read the server again. */
  readonly onSaved: () => void | Promise<unknown>
}

/** A create hands what the sheet shows to its caller, who owns the call. */
export interface SheetCreate {
  readonly kind: 'create'
  readonly busy: boolean
  readonly onSubmit: (values: FormValues) => void
}

export interface SettingsFormSheetProps {
  readonly title: string
  readonly schema: ConfigUISchemaWithValues
  /** What every field holds before any edit (`startValues`). */
  readonly start: FormValues
  /** Limits the sheet to some sections; `showWhen` still reads the whole form. */
  readonly sectionIds?: readonly string[]
  /** Values of other surfaces a `showWhen` may read. */
  readonly visibilityContext?: FormValues
  readonly note?: string
  readonly submitLabel: string
  readonly save: SheetEdit | SheetCreate
  /** Cancel, and the close after a Save that landed (or that had nothing to send). */
  readonly onClose: () => void
}

interface SaveOutcome {
  readonly sent: number
  readonly failures: ReadonlyMap<string, string>
  readonly dropped: readonly string[]
}

const NOTHING_SENT: SaveOutcome = { sent: 0, failures: new Map(), dropped: [] }

function readOnlyText(field: SheetField, value: unknown, t: Translate): string {
  if (field.drawing.kind !== 'readOnly') return ''
  const { widget, options } = field.drawing
  if (widget === 'secret') return t(secretIsSet(value) ? 'form.secretSet' : 'form.notSet')
  const text = textOf(widget, value)
  if (text === '') return t('form.notSet')
  if (widget === 'boolean') return t(text === BOOLEAN_ON ? 'form.on' : 'form.off')
  return options.find((option) => option.value === text)?.label ?? text
}

function noteSpec(field: SheetField, value: unknown, t: Translate): FormFieldSpec {
  const text =
    field.drawing.kind === 'info'
      ? field.drawing.text
      : t('form.readOnly', {
          label: field.label,
          value: readOnlyText(field, value, t),
        })
  return { id: field.id, label: field.label, kind: 'note', text }
}

interface SpecContext {
  readonly start: FormValues
  readonly creating: boolean
  readonly t: Translate
}

function validatorOf(field: InputField, ctx: SpecContext): FormFieldSpec['validate'] {
  const { widget, options } = field.drawing
  if (widget === 'secret') return undefined
  const shown = textOf(widget, ctx.start[field.id])
  return (text) => {
    const problem = textProblem(field.drawing, text, shown)
    if (problem !== null) {
      return ctx.t(`form.${problem}`, {
        choices: options.map((option) => option.value).join(', '),
      })
    }
    // A stored value an edit did not touch is the hub's: only an edit is held to the form's rules.
    if (!ctx.creating && text === shown) return null
    const error = validateField(field.field, valueOf(widget, text))
    if (error === null || !blocksSave(field.field, error)) return null
    const wording = ruleWording(error)
    return wording === null ? null : ctx.t(wording.key, wording.params)
  }
}

function inputSpec(field: InputField, ctx: SpecContext): FormFieldSpec {
  const { widget, options } = field.drawing
  const source = field.field
  return {
    id: field.id,
    label: field.label,
    kind: widget,
    required: 'required' in source && source.required === true,
    placeholder:
      'placeholder' in source && typeof source.placeholder === 'string'
        ? source.placeholder
        : undefined,
    help:
      'description' in source && typeof source.description === 'string'
        ? source.description
        : undefined,
    options: widget === 'select' ? options : undefined,
    isSet: widget === 'secret' ? secretIsSet(ctx.start[field.id]) : undefined,
    validate: validatorOf(field, ctx),
  }
}

export function SettingsFormSheet({
  title,
  schema,
  start,
  sectionIds,
  visibilityContext,
  note,
  submitLabel,
  save,
  onClose,
}: SettingsFormSheetProps): React.JSX.Element {
  const t = useAdminT()
  const notice = useNotice()
  const isAdmin = useKitIsAdmin()
  const execute = useCapExecutor()
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const [secrets, setSecrets] = useState<Readonly<Record<string, SecretChange>>>({})
  const outcome = useRef<SaveOutcome>(NOTHING_SENT)
  const latest = useRef({ save, onClose })
  latest.current = { save, onClose }

  const deferred = useMemo(() => deferAll(schema), [schema])
  const editWriter = save.kind === 'edit' ? save.writer : null
  const writer = useMemo<SettingsWriter | undefined>(() => {
    if (editWriter === null) return undefined
    const inner = changedOnly(editWriter, start)
    return {
      toCalls(patch) {
        const plan = inner.toCalls(patch)
        outcome.current = { ...outcome.current, sent: plan.calls.length }
        return plan
      },
      readFailures(plan, results) {
        const failures = inner.readFailures(plan, results)
        outcome.current = { ...outcome.current, failures }
        return failures
      },
    }
  }, [editWriter, start])

  const form = useSettingsForm({
    schema: deferred,
    serverValues: start,
    registry: NATIVE_FIELD_WIDGETS,
    isAdmin,
    ...(visibilityContext === undefined ? {} : { visibilityContext }),
    ...(writer === undefined ? {} : { writer, execute }),
    onDroppedKeys: (dropped) => {
      outcome.current = { ...outcome.current, dropped }
    },
    onSaved: async () => {
      const { save: current, onClose: close } = latest.current
      if (current.kind !== 'edit') return
      const { sent, failures, dropped } = outcome.current
      if (failures.size > 0 || dropped.length > 0) {
        // The sheet stays open with what was typed: a refused Save loses nothing.
        const labels = fieldLabels(form.plan)
        const unowned = dropped.map((key) => labels.get(key) ?? key).join(', ')
        notice({
          title: current.failedTitle,
          message: [
            ...writeReasons(Object.fromEntries(failures)),
            ...(dropped.length === 0 ? [] : [t('form.noDestination', { labels: unowned })]),
          ].join('\n'),
        })
        return
      }
      try {
        if (sent > 0) await current.onSaved()
      } finally {
        close()
      }
    },
  })

  const sheet = useMemo(
    () => sheetPlan(form.plan, deferred, form.values, sectionIds),
    [form.plan, deferred, form.values, sectionIds],
  )
  const inputs = useMemo(() => sheet.fields.filter(isInputField), [sheet])
  const creating = save.kind === 'create'
  const fields = useMemo<readonly FormFieldSpec[]>(() => {
    const ctx: SpecContext = { start, creating, t }
    return sheet.fields.map((field) =>
      isInputField(field) ? inputSpec(field, ctx) : noteSpec(field, form.values[field.id], t),
    )
  }, [sheet, start, creating, form.values, t])
  const values = useMemo(() => {
    const out: Record<string, string> = {}
    for (const field of inputs) {
      out[field.id] = typed[field.id] ?? textOf(field.drawing.widget, form.values[field.id])
    }
    return out
  }, [inputs, typed, form.values])

  const onChange = (id: string, text: string): void => {
    const field = inputs.find((candidate) => candidate.id === id)
    // A host that draws a note as a text field may report typing in it: a note holds no value.
    if (field === undefined || field.drawing.widget === 'secret') return
    setTyped((current) => ({ ...current, [id]: text }))
    const shown = textOf(field.drawing.widget, start[id])
    // A text that is not a value yet stays in the field; Save is refused until it is one.
    if (textProblem(field.drawing, text, shown) !== null) return
    form.change(id, valueOf(field.drawing.widget, text))
  }

  const onSecretChange = (id: string, change: SecretChange): void => {
    setSecrets((current) => ({ ...current, [id]: change }))
    form.change(id, secretValue(change, start[id]))
  }

  const hasTextProblem = (): boolean =>
    inputs.some((field) => {
      if (field.drawing.widget === 'secret') return false
      const shown = textOf(field.drawing.widget, start[field.id])
      return textProblem(field.drawing, values[field.id] ?? '', shown) !== null
    })

  const onSubmit = (): void => {
    // The host refuses Submit on a field error; this is the same check for a host that did not.
    if (hasTextProblem()) return
    if (save.kind === 'create') {
      const keys = inputs.map((field) => field.id)
      const all = deferred.sections.flatMap((section) => section.fields)
      if (Object.keys(validateKeys(all, form.values, keys, 'blocking')).length > 0) return
      save.onSubmit(shownValues(sheet.fields, form.values))
      return
    }
    if (form.pendingKeys.length === 0) {
      onClose()
      return
    }
    outcome.current = NOTHING_SENT
    form.save()
  }

  return (
    <FormSheet
      visible
      title={title}
      note={note}
      fields={fields}
      values={values}
      secrets={secrets}
      onChange={onChange}
      onSecretChange={onSecretChange}
      submitLabel={submitLabel}
      busy={save.kind === 'create' ? save.busy : form.saving}
      onSubmit={onSubmit}
      onCancel={onClose}
    />
  )
}
