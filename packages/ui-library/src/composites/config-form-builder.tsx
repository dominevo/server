import { useRef, useState, type ComponentType, type JSX } from 'react'
import type {
  ConfigUISchema,
  ConfigUISchemaWithValues,
  ConfigSection,
  ConfigSectionWithValues,
  ConfigField,
  FieldProbeResult,
} from '@dominevo/types'
import { FieldErrorsContext } from './config-field-error'
import { ConfigFormField, WEB_FIELD_WIDGETS, type ConfigFormFieldProps } from './config-form-field'
import { planSettingsForm } from '../headless/settings-form/form-plan'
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

export interface ConfigFormBuilderProps {
  schema: ConfigUISchema | ConfigUISchemaWithValues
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
  /**
   * Values owned by fields that are NOT in `schema` (another tab of the same
   * device form). Read by `showWhen` and by nothing else: they never reach
   * `onChange`, so they cannot become a pending edit. Without this a field
   * gated on a sibling-tab key is hidden forever, because an absent key reads
   * as "not selected".
   */
  visibilityContext?: Record<string, unknown>
  /**
   * Section chrome that adapts to its content (the admin pages' rendering): a section with
   * no visible field (or no field at all) is left out, a `showWhen` default is looked up
   * among the SECTION's own fields, a section with no title and no description (or a lone
   * `widget` field, which draws its own header) has no header row, a lone widget is mounted
   * without the grid, and a header-less accordion is never sealed. Off (default): every
   * declared section is drawn with its header and defaults resolve across the whole form.
   */
  adaptiveSections?: boolean
  /**
   * The component that draws one field, `ConfigFormField` by default. A host wraps it to
   * take over a field kind the library does not draw itself and hands every other field
   * back to `ConfigFormField`.
   */
  fieldComponent?: ComponentType<ConfigFormFieldProps>
  /**
   * Operator text per field key, drawn under that field (a broken rule, a refused write).
   * Empty or absent changes nothing in the DOM.
   */
  fieldErrors?: Readonly<Record<string, string>>
}

type SchemaSection = ConfigSection | ConfigSectionWithValues

// ---------------------------------------------------------------------------
// Section grid (shared by SectionCard and bare mode)
// ---------------------------------------------------------------------------

/**
 * The sections worth drawing for these values: a section whose every field is hidden by its
 * `showWhen` (a provider's section while another provider is selected) would be a bare header, so
 * it is left out. A section declared with no fields at all is the author's choice and stays.
 * The judgement is the engine's (`planSettingsForm`), so the web and the viewer agree on it.
 */
function planVisibility(
  schema: ConfigFormBuilderProps['schema'],
  values: Record<string, unknown>,
  showWhenScope: 'section' | 'form',
): readonly boolean[] {
  const plan = planSettingsForm(schema, values, {
    registry: WEB_FIELD_WIDGETS,
    // Role gating of a field is `ConfigFormField`'s own; the plan is asked about visibility only.
    isAdmin: true,
    showWhenScope,
  })
  return plan.sections.map((section) => section.visible)
}

function visibleSections(
  schema: ConfigFormBuilderProps['schema'],
  values: Record<string, unknown>,
): readonly SchemaSection[] {
  const sections: readonly SchemaSection[] = schema.sections
  const visible = planVisibility(schema, values, 'form')
  return sections.filter((section, index) => section.fields.length === 0 || visible[index] === true)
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
  adaptive,
  visible,
  FieldComponent,
}: {
  section: SchemaSection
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
  adaptive: boolean
  /** Adaptive only: the engine's verdict that one of the section's own fields is visible. */
  visible: boolean
  FieldComponent: ComponentType<ConfigFormFieldProps>
}) {
  const [collapsed, setCollapsed] = useState(section.defaultCollapsed ?? false)
  const isAccordion = section.style === 'accordion'

  // Adaptive: a `showWhen` resolves against the SECTION's own fields, and a section whose
  // every field is gated out (motion tuning while `analyzer` is not a source) is not drawn
  // at all instead of leaving a card with just its header. Structural fields carry no
  // `showWhen`, so a section of only those still renders.
  const sectionFields: readonly ConfigField[] = section.fields
  const scopeFields = adaptive ? sectionFields : allFields
  if (adaptive && !visible) {
    return null
  }

  // Container-query driven responsive grid — see lib/form-grid.ts.
  const gridClass = formGridClassWithGap(section.columns)

  // Adaptive: a section whose whole content is ONE `widget` field is a full-bleed mount; the
  // widget draws its own header, so the card keeps its border and padding but no title row.
  // An untitled section is chromeless too (the parent tab label already says it).
  const singleWidgetField =
    adaptive && sectionFields.length === 1 && sectionFields[0]?.type === 'widget'
      ? sectionFields[0]
      : undefined
  const hideHeader =
    adaptive && (singleWidgetField !== undefined || (!section.title && !section.description))

  const heading = (
    <div>
      {(!adaptive || section.title) && (
        <h3 className="text-caption font-semibold text-foreground-subtle uppercase tracking-wider">
          {resolveLabel(section.title, translationFn)}
        </h3>
      )}
      {section.description && (
        <p className={`text-caption text-foreground-subtle mt-0.5 ${FORM_DESCRIPTION_MEASURE}`}>
          {resolveLabel(section.description, translationFn)}
        </p>
      )}
    </div>
  )

  return (
    <div
      className="@container rounded-lg border border-border bg-surface p-3"
      data-settings-section={section.id}
    >
      {!hideHeader &&
        (isAccordion ? (
          <button // ui-check-ok: full-width disclosure header row; Button chrome breaks the section strip
            type="button"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
            className="flex w-full items-center justify-between mb-2 text-left"
          >
            {heading}
            <DisclosureChevron expanded={!collapsed} className="ml-2" />
          </button>
        ) : (
          <div className="flex items-center justify-between mb-2">{heading}</div>
        ))}
      {/* A header-less accordion has nothing to click open: never seal it. */}
      {!(collapsed && !hideHeader) &&
        (singleWidgetField !== undefined ? (
          <FieldComponent
            key={singleWidgetField.key}
            field={singleWidgetField}
            allFields={scopeFields}
            values={values}
            onChange={onChange}
            disabled={disabled}
            translationFn={translationFn}
            onTestField={onTestField}
            externalProbe={probeResults?.[singleWidgetField.key]}
            onAction={onAction}
            onChangeMany={onChangeMany}
          />
        ) : (
          <FormColumnsContext.Provider value={section.columns}>
            <div className={gridClass}>
              {sectionFields.map((field) => (
                <FieldComponent
                  key={field.key}
                  field={field}
                  allFields={scopeFields}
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
        ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ConfigFormBuilder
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
  visibilityContext,
  adaptiveSections = false,
  fieldComponent = ConfigFormField,
  fieldErrors,
}: ConfigFormBuilderProps): JSX.Element {
  // The provider is always mounted: toggling it with the errors would remount the form and drop
  // the focus of the field being typed in. It draws nothing of its own.
  return (
    <FieldErrorsContext.Provider value={fieldErrors}>
      <ConfigFormBuilderBody
        schema={schema}
        values={values}
        onChange={onChange}
        disabled={disabled}
        translationFn={translationFn}
        onTestField={onTestField}
        probeResults={probeResults}
        onClearProbe={onClearProbe}
        onAction={onAction}
        bare={bare}
        visibilityContext={visibilityContext}
        adaptiveSections={adaptiveSections}
        fieldComponent={fieldComponent}
      />
    </FieldErrorsContext.Provider>
  )
}

function ConfigFormBuilderBody({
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
  visibilityContext,
  adaptiveSections = false,
  fieldComponent = ConfigFormField,
}: ConfigFormBuilderProps): JSX.Element {
  // The form's own values win over the context: a key present in both is the
  // form's own field, edited here.
  const renderedValues = visibilityContext ? { ...visibilityContext, ...values } : values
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

  const sections: readonly SchemaSection[] = schema.sections
  const allFields: readonly ConfigField[] = sections.flatMap((section) => section.fields)
  const FieldComponent = fieldComponent

  if (bare) {
    // Honor section.columns (same grids as SectionCard) — still no
    // title/border chrome. Flattening to grid-cols-1 hid multi-col
    // schemas inside ItemFormDialog (OIDC, Training Providers, …).
    return (
      <div className={FORM_SECTIONS_GAP}>
        {visibleSections(schema, renderedValues).map((section) => (
          <div key={section.id} className="@container" data-settings-section={section.id}>
            <FormColumnsContext.Provider value={section.columns}>
              <div className={formGridClassWithGap(section.columns)}>
                {section.fields.map((field) => (
                  <FieldComponent
                    key={field.key}
                    field={field}
                    allFields={allFields}
                    values={renderedValues}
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

  // Adaptive sections drop themselves when empty, so every declared section goes to its card;
  // the default drops them here, judged against the whole form's fields.
  const sectionVisible = adaptiveSections ? planVisibility(schema, renderedValues, 'section') : []
  const drawn = adaptiveSections ? sections : visibleSections(schema, renderedValues)

  return (
    <div className={FORM_SECTIONS_GAP}>
      {drawn.map((section, index) => (
        <SectionCard
          // `id + index` stays stable AND tolerates several contributors emitting the same
          // section.id (the aggregator does not namespace ids).
          key={adaptiveSections ? `${section.id}-${index}` : section.id}
          section={section}
          allFields={allFields}
          values={renderedValues}
          onChange={handleFieldChange}
          disabled={disabled}
          translationFn={translationFn}
          onTestField={onTestField}
          probeResults={probeResults}
          onAction={onAction}
          onChangeMany={handleChangeMany}
          adaptive={adaptiveSections}
          visible={sectionVisible[index] === true}
          FieldComponent={FieldComponent}
        />
      ))}
    </div>
  )
}
