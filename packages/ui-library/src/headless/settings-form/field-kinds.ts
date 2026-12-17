/**
 * What each field kind IS, decided once for every platform: the traits table,
 * and how a field resolves against what a renderer can draw.
 *
 * The table is `satisfies Record<ConfigField['type'], ...>`: a kind added to
 * `@dominevo/types` is a compile error here until somebody classifies it, so a
 * new kind can never reach a renderer unclassified.
 */
import type { ConfigField } from '@dominevo/types'
import { canEditField } from './device-sections'
import { isFieldVisible } from './visibility'

export type FieldKind = ConfigField['type']

export interface FieldKindTraits {
  /** The field stores a value the form reads and writes under its `key`. */
  readonly valueBearing: boolean
  /** The field holds other fields (`group`, `sub-tabs`). */
  readonly container: boolean
  /** No pending-edit semantics: the field acts on interaction (a button, a divider). */
  readonly alwaysImmediate: boolean
  /** The operator can change its value through a widget. */
  readonly editable: boolean
  /** The field runs an action on press; it carries no value of its own. */
  readonly action: boolean
}

const VALUE: FieldKindTraits = {
  valueBearing: true,
  container: false,
  alwaysImmediate: false,
  editable: true,
  action: false,
}
const CONTAINER: FieldKindTraits = {
  valueBearing: false,
  container: true,
  alwaysImmediate: false,
  editable: false,
  action: false,
}
const STATIC: FieldKindTraits = {
  valueBearing: false,
  container: false,
  alwaysImmediate: true,
  editable: false,
  action: false,
}
const BUTTON: FieldKindTraits = {
  valueBearing: false,
  container: false,
  alwaysImmediate: true,
  editable: false,
  action: true,
}
const DISPLAY: FieldKindTraits = {
  valueBearing: false,
  container: false,
  alwaysImmediate: false,
  editable: false,
  action: false,
}
const ACTION: FieldKindTraits = {
  valueBearing: false,
  container: false,
  alwaysImmediate: false,
  editable: false,
  action: true,
}

const KIND_TABLE = {
  text: VALUE,
  number: VALUE,
  boolean: VALUE,
  select: VALUE,
  multiselect: VALUE,
  timezone: VALUE,
  datetime: VALUE,
  duration: VALUE,
  'time-window': VALUE,
  color: VALUE,
  icon: VALUE,
  // Written only through its cap's image methods, never by the form save.
  image: DISPLAY,
  password: VALUE,
  textarea: VALUE,
  slider: VALUE,
  tags: VALUE,
  schedule: VALUE,
  group: CONTAINER,
  'sub-tabs': CONTAINER,
  separator: STATIC,
  info: STATIC,
  button: BUTTON,
  'qr-code': DISPLAY,
  'object-array': DISPLAY,
  'editable-array': VALUE,
  'model-selector': VALUE,
  'storage-location': VALUE,
  probe: VALUE,
  'node-select': VALUE,
  'node-multiselect': VALUE,
  'node-path': VALUE,
  'device-select': VALUE,
  'device-multiselect': VALUE,
  'notification-target-select': VALUE,
  'notification-target-multiselect': VALUE,
  'instance-select': VALUE,
  widget: DISPLAY,
  'addon-action-select': VALUE,
  'addon-action-button': ACTION,
  'device-action-button': ACTION,
  'account-sign-in': ACTION,
  'secret-presence': DISPLAY,
} satisfies Record<FieldKind, FieldKindTraits>

export const FIELD_KIND_TRAITS: Readonly<Record<FieldKind, FieldKindTraits>> = KIND_TABLE

export function traitsOf(field: { readonly type: FieldKind }): FieldKindTraits {
  return FIELD_KIND_TRAITS[field.type]
}

/** What one platform can draw, by kind. A kind with no entry degrades to `unsupported`. */
export type FieldWidgetRegistry<W> = Readonly<Partial<Record<FieldKind, W>>>

export type FieldDisposition =
  | { readonly kind: 'hidden' }
  | {
      readonly kind: 'widget'
      readonly type: FieldKind
      /** The field stores a list of its primitive (`multiple`). */
      readonly multiple: boolean
    }
  | {
      readonly kind: 'readonly'
      readonly reason: 'readonlyField' | 'role'
      readonly type: FieldKind
      readonly multiple: boolean
    }
  /** The platform has no widget for this kind (or the kind is newer than this build). */
  | { readonly kind: 'unsupported'; readonly type: string }

export interface ResolveFieldContext {
  /** The values `showWhen` reads (the form's, over any read-only context). */
  readonly values: Readonly<Record<string, unknown>>
  /** Sibling fields, for the schema default of a `showWhen` target. */
  readonly allFields?: readonly ConfigField[]
  readonly registry: FieldWidgetRegistry<unknown>
  readonly isAdmin: boolean
}

function isMultiple(field: ConfigField): boolean {
  return traitsOf(field).valueBearing && 'multiple' in field && field.multiple !== undefined
}

/**
 * The one decision per field: hidden, drawn, drawn read-only, or not drawable
 * here. `showWhen`, `multiple`, `readonlyField` and `minRole` are judged here
 * and nowhere else.
 */
export function resolveField(field: ConfigField, ctx: ResolveFieldContext): FieldDisposition {
  if (!isFieldVisible(field, { ...ctx.values }, ctx.allFields)) return { kind: 'hidden' }
  if (ctx.registry[field.type] === undefined) return { kind: 'unsupported', type: field.type }
  const multiple = isMultiple(field)
  if (traitsOf(field).editable) {
    if ('readonlyField' in field && field.readonlyField === true) {
      return {
        kind: 'readonly',
        reason: 'readonlyField',
        type: field.type,
        multiple,
      }
    }
    if ('minRole' in field && !canEditField(ctx.isAdmin, field.minRole)) {
      return { kind: 'readonly', reason: 'role', type: field.type, multiple }
    }
  }
  return { kind: 'widget', type: field.type, multiple }
}
