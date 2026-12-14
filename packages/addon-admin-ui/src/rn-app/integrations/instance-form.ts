/**
 * instance-form — what an integration's form is besides its provider's fields, pure: the name. The
 * record's name is not a field of the provider's form and is not stored with its values, so the
 * sheet gets it as a section of its own, and a Save carries it beside the changed values in the one
 * `updateInstance` call.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import {
  formStartValues,
  instanceWriter,
  type SettingsWriter,
  type WritePlan,
} from '@dominevo/ui-library/headless'
import { startValues, type FormValues } from '../forms/form-schema.js'

/** The sheet's own field for the instance name; a form key cannot collide with it. */
export const INSTANCE_NAME_KEY = 'instance:name'
const IDENTITY_SECTION = 'instance:identity'

/** The provider's form with the name as its first field. */
export function withInstanceName(
  form: ConfigUISchemaWithValues,
  nameLabel: string,
): ConfigUISchemaWithValues {
  return {
    ...form,
    sections: [
      {
        id: IDENTITY_SECTION,
        title: '',
        fields: [
          {
            type: 'text',
            key: INSTANCE_NAME_KEY,
            label: nameLabel,
            required: true,
            value: '',
          },
        ],
      },
      ...form.sections,
    ],
  }
}

/**
 * What the sheet starts from: the record's stored values (without its on/off switch, which only the
 * row's own control writes), the form's defaults, and the name.
 */
export function instanceStart(
  form: ConfigUISchemaWithValues,
  formValues: FormValues,
  name: string,
): FormValues {
  return {
    ...startValues(form, formStartValues(formValues, form)),
    [INSTANCE_NAME_KEY]: name,
  }
}

export interface NamedInstance {
  readonly name: string
  readonly values: FormValues
}

/** A create's values, the name taken out of them. */
export function splitInstanceName(shown: FormValues): NamedInstance {
  const { [INSTANCE_NAME_KEY]: typed, ...values } = shown
  return { name: typeof typed === 'string' ? typed.trim() : '', values }
}

export interface NamedInstanceTarget {
  readonly addonId: string
  readonly id: string
  /** The name the record has now. */
  readonly name: string
  /** The values the record stores (secrets in their stored view). */
  readonly stored: FormValues
}

/**
 * The engine's instance writer, with what this hub call needs beside it: the provider, and the new
 * name when it was changed. A rename alone is a call with no values; a name emptied or left as it
 * was is no change.
 */
export function namedInstanceWriter(target: NamedInstanceTarget): SettingsWriter {
  const inner = instanceWriter({ id: target.id, stored: target.stored })
  return {
    toCalls(patch): WritePlan {
      const { name, values } = splitInstanceName(patch)
      const renamed = name !== '' && name !== target.name
      const plan = inner.toCalls(values)
      const call = plan.calls[0]
      if (call === undefined && !renamed) return plan
      return {
        calls: [
          {
            cap: 'integration-instances',
            method: 'updateInstance',
            input: {
              values: {},
              ...call?.input,
              id: target.id,
              addonId: target.addonId,
              ...(renamed ? { name } : {}),
            },
          },
        ],
        keysByCall: [[...(plan.keysByCall[0] ?? []), ...(renamed ? [INSTANCE_NAME_KEY] : [])]],
        dropped: plan.dropped,
      }
    },
    readFailures: (plan, results) => inner.readFailures(plan, results),
  }
}
