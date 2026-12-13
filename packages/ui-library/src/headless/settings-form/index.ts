/** The platform-free settings-form engine (headless: no DOM, no styling). */
export { isFieldVisible, buildVisibilityContext } from './visibility'
export {
  extractValues,
  fieldKey,
  fieldMeta,
  fieldValue,
  findWriter,
  isStructuralField,
  walkFields,
} from './schema'
export {
  DEVICE_EXPORT_CAP_NAME,
  DEVICE_EXPORT_TAB_ID,
  DEVICE_EXPORT_TAB_LABEL,
  DEVICE_EXPORT_TAB_ORDER,
  EXTENSIONS_PANEL_WIDGET_ID,
  canEditField,
  enforceRoleAcl,
  forceReadonly,
  forceReadonlyOnSection,
  hasConfigTabContent,
  isConfigTabSection,
  isDeviceExportSection,
  isExtensionsPanelSection,
  orderSections,
  showReadOnlyExtensionsInConfig,
} from './device-sections'
export { isImmediateField, useFormSaveController } from './draft'
export type { FormSaveController, FormSaveControllerOptions } from './draft'
export {
  diffInstanceValues,
  formStartValues,
  valuesEqual,
} from './instance-values'
export { FIELD_KIND_TRAITS, resolveField, traitsOf } from './field-kinds'
export type {
  FieldDisposition,
  FieldKind,
  FieldKindTraits,
  FieldWidgetRegistry,
  ResolveFieldContext,
} from './field-kinds'
export { planSettingsForm } from './form-plan'
export type {
  FormPlan,
  PlanContext,
  PlanField,
  PlanSection,
  PlanTab,
  PlannableSchema,
} from './form-plan'
export { validateField, validateKeys } from './validation'
export type { FieldError, FieldErrorCode } from './validation'
export { isRecord } from './cap-call'
export type { CapCall, CapCallResults, ExecuteCalls } from './cap-call'
export {
  assignResult,
  actionCall,
  findAddonActionTarget,
  formatSuccess,
  isActionField,
  resolveActionParams,
} from './actions'
export type {
  ActionCallContext,
  ActionField,
  AddonActionTarget,
} from './actions'
export {
  deviceWriter,
  immediatePlans,
  instanceWriter,
  scopedSettingsWriter,
} from './writers'
export type {
  InstanceTarget,
  ScopedSettingsTarget,
  SettingsPatch,
  SettingsWriter,
  WritePlan,
} from './writers'
export { useSettingsForm } from './use-settings-form'
export type {
  ActionOutcome,
  SettingsFormController,
  UseSettingsFormOptions,
} from './use-settings-form'
export { DEVICE_AGGREGATE_FIXTURE } from './fixtures'
