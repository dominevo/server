import {
  ConfigFormField,
  type ConfigFormFieldProps,
  FORM_DESCRIPTION_MEASURE,
  fieldSpan,
  FormFieldError,
  formSpanClass,
  useFormColumns,
  isFieldVisible,
  OptionSelect,
  resolveLabel,
  type OptionSelectOption,
} from '@dominevo/ui-library'
import type { NcSchedule } from '@dominevo/types'
import type {
  ConfigField,
  ConfigMultiSelectField,
  ConfigOption,
  ConfigTagsField,
} from '../../types/config-ui'
import { ScheduleField } from '../../pages/system/notification-schedule-field'
import { shouldUseSearchableMultiSelect } from './searchable-multiselect-filter'
import { useTranslation } from 'react-i18next'

function asNcSchedule(value: unknown): NcSchedule | undefined {
  if (value === null || value === undefined) return undefined
  if (typeof value !== 'object') return undefined
  const windows = Reflect.get(value, 'windows')
  if (!Array.isArray(windows) || windows.length === 0) return undefined
  return value as NcSchedule
}

function isMultiSelectField(field: ConfigField): field is ConfigMultiSelectField {
  return field.type === 'multiselect'
}

function tagsFieldOptions(field: ConfigTagsField): readonly OptionSelectOption[] {
  const suggestions = field.suggestions
  if (suggestions === undefined || suggestions.length === 0) return []
  return suggestions.map((s) => ({ value: s, label: s }))
}

function multiSelectOptions(options: readonly ConfigOption[]): readonly OptionSelectOption[] {
  return options.map((o) => ({
    value: o.value,
    label: o.label,
    ...(o.description !== undefined ? { description: o.description } : {}),
    ...(o.iconId !== undefined ? { iconId: o.iconId } : {}),
  }))
}

function selectedStrings(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string')
}

// ---------------------------------------------------------------------------
// Field renderer with searchable-multiselect interception
// ---------------------------------------------------------------------------

/**
 * Renders one field. A `multiselect` with a large option set is swapped for
 * the searchable combobox (the flat chip toggle is unusable past a handful
 * of options); everything else delegates to the shared ui-library field.
 * Small multiselects keep the compact chip toggle.
 *
 * The searchable path re-implements the `showWhen` gate via the shared
 * `isFieldVisible` helper because it bypasses the ui-library `FormField`
 * (which normally applies it), so mode-conditional visibility is preserved.
 */
function AdminFormField(props: ConfigFormFieldProps) {
  const { field, values, onChange, disabled, translationFn, allFields } = props
  const { t } = useTranslation()
  // These branches bypass the library field wrapper, so they take their own
  // span from the shared grid module (full-row kinds take the row).
  const spanClass = formSpanClass(fieldSpan(field), useFormColumns())
  // Tags (catalog + free-form) share OptionSelect multi with creatable.
  if (field.type === 'tags') {
    if (!isFieldVisible(field, values, allFields)) return null
    const creatable = field.creatable !== false
    return (
      <div className={spanClass}>
        <OptionSelect
          mode="multi"
          options={tagsFieldOptions(field)}
          value={selectedStrings(values[field.key])}
          onChange={(v) => onChange(field.key, v)}
          disabled={disabled === true || field.disabled === true}
          creatable={creatable}
          {...(field.createLabel !== undefined ? { createLabel: field.createLabel } : {})}
          {...(field.maxTags !== undefined ? { maxItems: field.maxTags } : {})}
          label={resolveLabel(field.label, translationFn)}
          description={
            field.description !== undefined
              ? resolveLabel(field.description, translationFn)
              : undefined
          }
          placeholder={
            field.placeholder ?? t('formBuilder.formBuilder.searchOrAdd', 'Search or add…')
          }
          testId={`config-tags-${field.key}`}
        />
        <FormFieldError fieldKey={field.key} />
      </div>
    )
  }
  // Same NcSchedule editor as Notification Center (`ScheduleField`).
  // `mode: 'times'` = punctual HH:MM; default `windows` = start→end bands.
  if (field.type === 'schedule') {
    if (!isFieldVisible(field, values, allFields)) return null
    const label = resolveLabel(field.label, translationFn)
    const description =
      field.description !== undefined ? resolveLabel(field.description, translationFn) : undefined
    const mode = field.mode === 'times' ? 'times' : 'windows'
    return (
      <div className={`space-y-1 ${spanClass}`} data-testid={`config-schedule-${field.key}`}>
        {label !== undefined && (
          <label className="block text-caption font-medium text-foreground-subtle">{label}</label>
        )}
        {description !== undefined && (
          <p className={`text-caption text-foreground-subtle ${FORM_DESCRIPTION_MEASURE}`}>
            {description}
          </p>
        )}
        <ScheduleField
          mode={mode}
          value={asNcSchedule(values[field.key])}
          onChange={(next) => onChange(field.key, next)}
        />
        <FormFieldError fieldKey={field.key} />
      </div>
    )
  }
  // Large multiselects (and creatable ones) use OptionSelect; small closed
  // catalogs keep the compact chip toggle in ConfigFormField.
  if (
    isMultiSelectField(field) &&
    (shouldUseSearchableMultiSelect(field.options.length) || field.creatable === true)
  ) {
    if (!isFieldVisible(field, values, allFields)) return null
    return (
      <div className={spanClass}>
        <OptionSelect
          mode="multi"
          options={multiSelectOptions(field.options)}
          value={selectedStrings(values[field.key])}
          onChange={(v) => onChange(field.key, v)}
          disabled={disabled === true || field.disabled === true}
          creatable={field.creatable === true}
          {...(field.createLabel !== undefined ? { createLabel: field.createLabel } : {})}
          {...(field.maxItems !== undefined ? { maxItems: field.maxItems } : {})}
          label={resolveLabel(field.label, translationFn)}
          description={
            field.description !== undefined
              ? resolveLabel(field.description, translationFn)
              : undefined
          }
          placeholder={
            field.placeholder ?? t('formBuilder.formBuilder.searchToAdd', 'Search to add…')
          }
          testId={`config-multiselect-${field.key}`}
          listboxId={`msel-${field.key}`}
        />
        <FormFieldError fieldKey={field.key} />
      </div>
    )
  }
  return <ConfigFormField {...props} />
}

/**
 * What the admin pages hand `ConfigFormBuilder`: sections that adapt to their content, and
 * the field kinds only the admin draws (schedule, tags, a large or creatable multiselect as
 * a searchable combobox). Spread it: `<ConfigFormBuilder {...ADMIN_FORM_PROPS} … />`.
 */
export const ADMIN_FORM_PROPS = {
  adaptiveSections: true,
  fieldComponent: AdminFormField,
} as const
