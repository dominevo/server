/**
 * sheet-model — a settings form as one phone sheet, pure. The engine's plan says what each field is
 * for this caller (`planSettingsForm`); this file lays the plan over the form it was made from, picks
 * what the sheet draws, and names what it leaves out. It also owns the two things a sheet does that
 * the web's Save bar does not: a create sends what the sheet shows, and nothing is written before
 * Save.
 */
import type { ConfigFieldWithValue, ConfigUISchemaWithValues } from '@dominevo/types'
import type {
  FieldError,
  FormPlan,
  PlanField,
  SettingsPatch,
  SettingsWriter,
} from '@dominevo/ui-library/headless'
import { planSettingsForm, valuesEqual } from '@dominevo/ui-library/headless'
import type { FormValues } from './form-schema.js'
import { NATIVE_FIELD_WIDGETS, drawingOf, type FieldDrawing } from './native-fields.js'

export type DrawnDrawing = Exclude<FieldDrawing, { readonly kind: 'none' | 'leftOut' }>

/** One field of the sheet. */
export interface SheetField {
  /** The kit field id: the form key, or a position for a text that has none. */
  readonly id: string
  readonly label: string
  readonly field: ConfigFieldWithValue
  readonly drawing: DrawnDrawing
}

export type InputField = SheetField & {
  readonly drawing: Extract<FieldDrawing, { readonly kind: 'input' }>
}

/** A setting of the form the sheet does not draw. */
export interface LeftOutField {
  readonly key: string
  readonly label: string
  /** Required and empty: a create cannot succeed without it. */
  readonly blocking: boolean
}

export interface SheetPlan {
  readonly fields: readonly SheetField[]
  readonly leftOut: readonly LeftOutField[]
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

interface Collected {
  readonly fields: SheetField[]
  readonly leftOut: LeftOutField[]
}

function collect(
  planned: readonly PlanField[],
  fields: readonly ConfigFieldWithValue[],
  values: FormValues,
  path: string,
  into: Collected,
): void {
  planned.forEach((plan, index) => {
    const field = fields[index]
    if (field === undefined) return
    const at = `${path}/${index}`
    if (field.type === 'group') {
      collect(plan.children, field.fields, values, at, into)
      return
    }
    if (field.type === 'sub-tabs') {
      plan.subTabs.forEach((tab, tabIndex) =>
        collect(tab.fields, field.tabs[tabIndex]?.fields ?? [], values, `${at}/${tabIndex}`, into),
      )
      return
    }
    const drawing = drawingOf(field, plan.disposition)
    if (drawing.kind === 'none') return
    const key: unknown = field.key
    if (drawing.kind === 'leftOut') {
      if (typeof key !== 'string') return
      const required = 'required' in field && field.required === true
      into.leftOut.push({
        key,
        label: plan.label,
        blocking: required && plan.disposition.kind !== 'readonly' && isBlank(values[key]),
      })
      return
    }
    if (drawing.kind !== 'info' && typeof key !== 'string') return
    into.fields.push({
      id: typeof key === 'string' ? key : `note:${at}`,
      label: plan.label,
      field,
      drawing,
    })
  })
}

/**
 * The sheet of a plan: the fields it draws, in the form's order, groups and sub-tabs flattened, and
 * the settings it leaves out. `sectionIds` limits it to some sections (one sheet per section of a
 * long form); the plan is made over the whole form either way, so `showWhen` reads every value.
 */
export function sheetPlan(
  plan: FormPlan,
  schema: ConfigUISchemaWithValues,
  values: FormValues,
  sectionIds?: readonly string[],
): SheetPlan {
  const into: Collected = { fields: [], leftOut: [] }
  plan.sections.forEach((section, index) => {
    const source = schema.sections[index]
    if (source === undefined) return
    if (sectionIds !== undefined && !sectionIds.includes(section.id)) return
    collect(section.fields, source.fields, values, `${section.id}`, into)
  })
  return into
}

/** What decides a field's place in the plan besides the form itself. */
export interface SheetCaller {
  readonly isAdmin: boolean
  /** Values of other surfaces a `showWhen` may read. */
  readonly visibilityContext?: FormValues
}

/**
 * The settings a sheet opened on these values would leave out: what a screen says before the sheet
 * is opened. Planned exactly as the sheet plans it.
 */
export function leftOutOf(
  schema: ConfigUISchemaWithValues,
  start: FormValues,
  caller: SheetCaller,
  sectionIds?: readonly string[],
): readonly LeftOutField[] {
  const plan = planSettingsForm(schema, start, {
    registry: NATIVE_FIELD_WIDGETS,
    isAdmin: caller.isAdmin,
    ...(caller.visibilityContext === undefined
      ? {}
      : { visibilityContext: caller.visibilityContext }),
  })
  return sheetPlan(plan, schema, start, sectionIds).leftOut
}

export function isInputField(field: SheetField): field is InputField {
  return field.drawing.kind === 'input'
}

/**
 * What a create sends: every field the sheet shows that holds something. A value the form hides is
 * not sent, an empty field leaves the provider its own default, and a secret travels only as typed
 * text.
 */
export function shownValues(fields: readonly SheetField[], values: FormValues): FormValues {
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    if (!isInputField(field)) continue
    const value = values[field.id]
    if (isBlank(value)) continue
    if (field.drawing.widget === 'secret' && typeof value !== 'string') continue
    out[field.id] = value
  }
  return out
}

function changed(start: FormValues, patch: SettingsPatch): SettingsPatch {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const before = start[key]
    if (isBlank(before) && isBlank(value)) continue
    if (!valuesEqual(before, value)) out[key] = value
  }
  return out
}

/**
 * A writer that sends only what differs from the values the sheet opened with. An edit typed back to
 * what it was is still a pending edit for the engine; without this it would be written, and a secret
 * left alone would travel as the hub's own view of it.
 */
export function changedOnly(writer: SettingsWriter, start: FormValues): SettingsWriter {
  return {
    toCalls: (patch) => writer.toCalls(changed(start, patch)),
    readFailures: (plan, results) => writer.readFailures(plan, results),
  }
}

function deferField(field: ConfigFieldWithValue): ConfigFieldWithValue {
  return 'immediate' in field && field.immediate === true ? { ...field, immediate: false } : field
}

/**
 * The same form with nothing written on change. On the web a field marked `immediate` acts at once;
 * a sheet has Cancel, and Cancel must leave the hub as it was, so every edit waits for Save.
 */
export function deferAll(schema: ConfigUISchemaWithValues): ConfigUISchemaWithValues {
  return {
    ...schema,
    sections: schema.sections.map((section) => ({
      ...section,
      immediate: false,
      fields: section.fields.map(deferField),
    })),
  }
}

/** A message of the app's catalogue, with what it interpolates. */
export interface Wording {
  readonly key: string
  readonly params: Readonly<Record<string, string | number>>
}

/** The words of a rule the form declares and a value breaks; `null` for one that never stops Save. */
export function ruleWording(error: FieldError): Wording | null {
  const limit = error.limit ?? ''
  switch (error.code) {
    case 'required':
      return { key: 'form.required', params: {} }
    case 'not-a-number':
      return { key: 'form.notANumber', params: {} }
    case 'below-min':
      return { key: 'form.tooSmall', params: { min: limit } }
    case 'above-max':
      return { key: 'form.tooLarge', params: { max: limit } }
    case 'too-long':
      return { key: 'form.tooLong', params: { max: limit } }
    case 'pattern-mismatch':
      return { key: 'form.patternMismatch', params: {} }
    case 'not-in-options':
      return null
  }
}

/** The distinct reasons a write did not land, in the order the fields are listed. */
export function writeReasons(writeErrors: Readonly<Record<string, string>>): readonly string[] {
  return [...new Set(Object.values(writeErrors))]
}
