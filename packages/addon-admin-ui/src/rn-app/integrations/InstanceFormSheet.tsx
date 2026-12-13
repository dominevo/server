/**
 * InstanceFormSheet — the sheet an integration's settings are typed in, for a create and for an edit:
 * the name, then the fields of the provider's form a phone can draw. The draft lives here until
 * Submit; Cancel drops it. A secret is drawn as a `SecretField`: set or not set, replace, remove,
 * never the stored value. A switch and a closed choice are the kit's `boolean` and `select` kinds
 * (host API 6); what the sheet leaves out is said in its note.
 */
import React, { useMemo, useState } from 'react'
import { FormSheet, type FormFieldSpec, type SecretChange } from '@dominevo/viewer-kit'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import {
  choiceProblem,
  initialText,
  numberProblem,
  secretIsSet,
  visibleFields,
  type DrawnField,
  type FormDraft,
  type InstanceForm,
  type StoredValues,
} from './instance-form-model.js'

/** The sheet's own field for the instance name; a form key cannot collide with it. */
const NAME_FIELD = 'instance:name'

export interface InstanceFormResult {
  readonly name: string
  readonly draft: FormDraft
}

export interface InstanceFormSheetProps {
  readonly title: string
  readonly form: InstanceForm
  /** The stored values of the instance being edited; empty for a create. */
  readonly stored: StoredValues
  readonly name: string
  /** What the sheet leaves out, said above its fields; absent when it draws the whole form. */
  readonly note?: string
  readonly submitLabel: string
  readonly busy: boolean
  readonly onSubmit: (result: InstanceFormResult) => void
  readonly onCancel: () => void
}

function validatorOf(field: DrawnField, t: Translate): FormFieldSpec['validate'] {
  if (field.kind === 'boolean' || field.kind === 'select') {
    return (value) => {
      const problem = choiceProblem(field, value)
      if (problem === null) return null
      return t(`integrations.settings.${problem}`, {
        choices: field.choices.map((choice) => choice.value).join(', '),
      })
    }
  }
  if (field.kind !== 'number') return undefined
  return (value) => {
    const problem = numberProblem(field, value)
    if (problem === null) return null
    return t(`integrations.settings.${problem}`, {
      min: field.min ?? '',
      max: field.max ?? '',
    })
  }
}

function specOf(field: DrawnField, stored: StoredValues, t: Translate): FormFieldSpec {
  return {
    id: field.key,
    label: field.label,
    kind: field.kind,
    required: field.required,
    placeholder: field.placeholder ?? undefined,
    help: field.help ?? undefined,
    options: field.kind === 'select' ? field.choices : undefined,
    isSet: field.kind === 'secret' ? secretIsSet(stored, field.key) : undefined,
    validate: validatorOf(field, t),
  }
}

export function InstanceFormSheet({
  title,
  form,
  stored,
  name,
  note,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: InstanceFormSheetProps): React.JSX.Element {
  const t = useAdminT()
  const [typedName, setTypedName] = useState(name)
  const [edited, setEdited] = useState<Readonly<Record<string, string>>>({})
  const [secrets, setSecrets] = useState<Readonly<Record<string, SecretChange>>>({})
  const text = useMemo(() => ({ ...initialText(form, stored), ...edited }), [form, stored, edited])
  const fields = useMemo<readonly FormFieldSpec[]>(
    () => [
      {
        id: NAME_FIELD,
        label: t('integrations.settings.name'),
        required: true,
      },
      ...visibleFields(form, stored, text).map((field) => specOf(field, stored, t)),
    ],
    [form, stored, text, t],
  )
  const values = useMemo(() => ({ ...text, [NAME_FIELD]: typedName }), [text, typedName])

  return (
    <FormSheet
      visible
      title={title}
      note={note}
      fields={fields}
      values={values}
      secrets={secrets}
      onChange={(id, value) => {
        if (id === NAME_FIELD) setTypedName(value)
        else setEdited((current) => ({ ...current, [id]: value }))
      }}
      onSecretChange={(id, change) => setSecrets((current) => ({ ...current, [id]: change }))}
      submitLabel={submitLabel}
      busy={busy}
      onSubmit={() =>
        onSubmit({
          name: typedName.trim(),
          draft: { form, stored, text, secrets },
        })
      }
      onCancel={onCancel}
    />
  )
}
