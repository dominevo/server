import { useRef, useState, type JSX } from 'react'
import type { ConfigUISchema, ConfigSection, ConfigField, FieldProbeResult } from '@dominevo/types'
import { ConfigFormField, isFieldVisible } from './config-form-field'
import { DisclosureChevron } from '../primitives/disclosure-chevron'
import type { ProbeState } from './config-form-field'
import {
  FORM_DESCRIPTION_MEASURE,
  FORM_SECTIONS_GAP,
  FormColumnsContext,
  formGridClassWithGap,
} from '../lib/form-grid'

// ---------------------------------------------------------------------------
// Translation support
// ---------------------------------------------------------------------------

export type TranslationFn = (key: string) => string

/** A field's action, routed by the host: `(action, fieldKey, input)` -> the action's result. */
export type FieldActionFn = (action: string, key: string, value?: unknown) => Promise<unknown>

/** Several form keys at once (a sign-in result written back into the form). */
type ChangeManyFn = (patch: Record<string, unknown>) => void

function isI18nKey(value: string): boolean {
  return /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(value)
}

export function resolveLabel(value: string | undefined, t?: TranslationFn): string | undefined {
  if (value === undefined) return undefined
  if (t && isI18nKey(value)) return t(value)
  return value
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface FormBuilderProps {
  schema: ConfigUISchema
  values: Record<string, unknown>
  onChange: (values: Record<string, unknown>) => void
  disabled?: boolean
  translationFn?: TranslationFn
  onTestField?: (key: string, value: unknown) => Promise<FieldProbeResult>
  /** External probe results from useProbeAll hook */
  probeResults?: Record<string, ProbeState>
  /** Callback to clear a probe result when a field value changes */
  onClearProbe?: (key: string) => void
  /**
   * A field's action (an account sign-in's begin / complete / sign out, an inline icon action):
   * the host routes it to the owning addon. A field that needs it and has none is disabled.
   */
  onAction?: FieldActionFn
  /**
   * Fields only — no section border, title or description. For a parent that
   * already frames the form (or wants a single field with no chrome).
   */
  bare?: boolean
}

// ---------------------------------------------------------------------------
// Section grid (shared by SectionCard and bare mode)
// ---------------------------------------------------------------------------

/**
 * The sections worth drawing for these values: a section whose every field is hidden by its
 * `showWhen` (a provider's section while another provider is selected) would be a bare header, so
 * it is left out. A section declared with no fields at all is the author's choice and stays.
 */
function visibleSections(
  allFields: readonly ConfigField[],
  schema: FormBuilderProps['schema'],
  values: Record<string, unknown>,
): readonly ConfigSection[] {
  return schema.sections.filter(
    (section) =>
      section.fields.length === 0 ||
      section.fields.some((field) => isFieldVisible(field, values, allFields)),
  )
}

// ---------------------------------------------------------------------------
// Section renderer
// ---------------------------------------------------------------------------

function SectionCard({
  section,
  allFields,
  values,
  onChange,
  disabled,
  translationFn,
  onTestField,
  probeResults,
  onAction,
  onChangeMany,
}: {
  section: ConfigSection
  /** Every field of the form: a `showWhen` may name a field of another section. */
  allFields: readonly ConfigField[]
  values: Record<string, unknown>
  onChange: (key: string, value: unknown) => void
  disabled?: boolean
  translationFn?: TranslationFn
  onTestField?: (key: string, value: unknown) => Promise<FieldProbeResult>
  probeResults?: Record<string, ProbeState>
  onAction?: FieldActionFn
  onChangeMany: ChangeManyFn
}) {
  const [collapsed, setCollapsed] = useState(section.defaultCollapsed ?? false)
  const isAccordion = section.style === 'accordion'

  // Container-query driven responsive grid — see lib/form-grid.ts.
  const gridClass = formGridClassWithGap(section.columns)

  return (
    <div
      className="@container rounded-lg border border-border bg-surface p-3"
      data-settings-section={section.id}
    >
      {isAccordion ? (
        <button // ui-check-ok: full-width disclosure header row; Button chrome breaks the section strip
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
          className="flex w-full items-center justify-between mb-2 text-left"
        >
          <div>
            <h3 className="text-caption font-semibold text-foreground-subtle uppercase tracking-wider">
              {resolveLabel(section.title, translationFn)}
            </h3>
            {section.description && (
              <p
                className={`text-caption text-foreground-subtle mt-0.5 ${FORM_DESCRIPTION_MEASURE}`}
              >
                {resolveLabel(section.description, translationFn)}
              </p>
            )}
          </div>
          <DisclosureChevron expanded={!collapsed} className="ml-2" />
        </button>
      ) : (
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="text-caption font-semibold text-foreground-subtle uppercase tracking-wider">
              {resolveLabel(section.title, translationFn)}
            </h3>
            {section.description && (
              <p
                className={`text-caption text-foreground-subtle mt-0.5 ${FORM_DESCRIPTION_MEASURE}`}
              >
                {resolveLabel(section.description, translationFn)}
              </p>
            )}
          </div>
        </div>
      )}
      {!collapsed && (
        <FormColumnsContext.Provider value={section.columns}>
          <div className={gridClass}>
            {section.fields.map((field) => (
              <ConfigFormField
                key={field.key}
                field={field}
                allFields={allFields}
                values={values}
                onChange={onChange}
                disabled={disabled}
                translationFn={translationFn}
                onTestField={onTestField}
                externalProbe={probeResults?.[field.key]}
                onAction={onAction}
                onChangeMany={onChangeMany}
              />
            ))}
          </div>
        </FormColumnsContext.Provider>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// FormBuilder
// ---------------------------------------------------------------------------

export function ConfigFormBuilder({
  schema,
  values,
  onChange,
  disabled,
  translationFn,
  onTestField,
  probeResults,
  onClearProbe,
  onAction,
  bare = false,
}: FormBuilderProps): JSX.Element {
  const handleFieldChange = (key: string, value: unknown) => {
    onChange({ ...values, [key]: value })
    onClearProbe?.(key)
  }
  // A field action resolves later (a sign-in round trip): its result merges into the values of
  // THAT moment, so an edit made while it was in flight survives.
  const latestValues = useRef(values)
  latestValues.current = values
  const handleChangeMany: ChangeManyFn = (patch) => {
    onChange({ ...latestValues.current, ...patch })
    for (const key of Object.keys(patch)) onClearProbe?.(key)
  }

  const allFields = schema.sections.flatMap((section) => section.fields)

  if (bare) {
    // Honor section.columns (same grids as SectionCard) — still no
    // title/border chrome. Flattening to grid-cols-1 hid multi-col
    // schemas inside ItemFormDialog (OIDC, Training Providers, …).
    return (
      <div className={FORM_SECTIONS_GAP}>
        {visibleSections(allFields, schema, values).map((section) => (
          <div key={section.id} className="@container" data-settings-section={section.id}>
            <FormColumnsContext.Provider value={section.columns}>
              <div className={formGridClassWithGap(section.columns)}>
                {section.fields.map((field) => (
                  <ConfigFormField
                    key={field.key}
                    field={field}
                    allFields={allFields}
                    values={values}
                    onChange={handleFieldChange}
                    disabled={disabled}
                    translationFn={translationFn}
                    onTestField={onTestField}
                    externalProbe={probeResults?.[field.key]}
                    onAction={onAction}
                    onChangeMany={handleChangeMany}
                  />
                ))}
              </div>
            </FormColumnsContext.Provider>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className={FORM_SECTIONS_GAP}>
      {visibleSections(allFields, schema, values).map((section) => (
        <SectionCard
          key={section.id}
          section={section}
          allFields={allFields}
          values={values}
          onChange={handleFieldChange}
          disabled={disabled}
          translationFn={translationFn}
          onTestField={onTestField}
          probeResults={probeResults}
          onAction={onAction}
          onChangeMany={handleChangeMany}
        />
      ))}
    </div>
  )
}
