/**
 * Field actions as call descriptors: which call a button sends, what it
 * carries, and what to do with the answer. Platform-free.
 */
import {
  isSecretClear,
  type ConfigAddonActionButtonField,
  type ConfigDeviceActionButtonField,
  type ConfigFieldWithValue,
} from '@dominevo/types'
import { isRecord, type CapCall } from './cap-call'

/** Where an `addon-action-button` field sends its call. */
export interface AddonActionTarget {
  readonly addonId: string
  readonly action: string
}

/**
 * Find the `addon-action-button` field a click came from. The form layer
 * reports only `(action, key)`; the owning addon is on the field, so the
 * dispatcher resolves it from the merged schema (fields nest inside groups and
 * sub-tabs). `null` when no such field exists. The walk descends only into
 * array-valued properties (a group's `fields`, a tab's field lists).
 */
export function findAddonActionTarget(
  sections: readonly { readonly fields: readonly unknown[] }[],
  action: string,
  key: string,
): AddonActionTarget | null {
  const walk = (nodes: readonly unknown[]): AddonActionTarget | null => {
    for (const node of nodes) {
      if (!isRecord(node)) continue
      if (
        node['type'] === 'addon-action-button' &&
        node['key'] === key &&
        node['action'] === action &&
        typeof node['addonId'] === 'string'
      ) {
        return { addonId: node['addonId'], action }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          const hit = walk(value)
          if (hit) return hit
        }
      }
    }
    return null
  }
  return walk(sections)
}

/**
 * The parameters a button sends: its static ones, plus form values named by
 * `paramsFromForm`. A keychain secret the form knows only as its view is sent
 * AS the view (the action's owner resolves it); a pending "Clear" is never a
 * parameter.
 */
export function resolveActionParams(
  field: {
    readonly paramsFromForm?: Readonly<Record<string, string>>
    readonly paramsStatic?: Readonly<Record<string, unknown>>
  },
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const params: Record<string, unknown> = { ...field.paramsStatic }
  if (field.paramsFromForm) {
    for (const [paramKey, formKey] of Object.entries(field.paramsFromForm)) {
      const v = values[formKey]
      if (v !== undefined && v !== null && v !== '' && !isSecretClear(v)) params[paramKey] = v
    }
  }
  return params
}

export interface ActionCallContext {
  readonly values: Readonly<Record<string, unknown>>
  /** The device the form belongs to, when it has one. */
  readonly deviceId?: number
  /** What the operator typed when the field asks for one value (`prompt`). */
  readonly promptValue?: string
}

export type ActionField = ConfigAddonActionButtonField | ConfigDeviceActionButtonField

/**
 * The call a button sends, or `null` when it cannot be sent (a device action
 * on a form with no device). The built-in device actions (rtsp token, probe)
 * are host handlers, not calls.
 */
export function actionCall(field: ActionField, ctx: ActionCallContext): CapCall | null {
  const params = resolveActionParams(field, ctx.values)
  if (field.type === 'addon-action-button') {
    if (field.prompt && ctx.promptValue !== undefined) params[field.prompt.param] = ctx.promptValue
    if (field.includeDeviceId === true && ctx.deviceId !== undefined)
      params['deviceId'] = ctx.deviceId
    return {
      cap: 'addons',
      method: 'custom',
      input: { addonId: field.addonId, action: field.action, input: params },
    }
  }
  if (ctx.deviceId === undefined) return null
  return {
    cap: 'device-manager',
    method: 'runDeviceAction',
    input: { deviceId: ctx.deviceId, action: field.action, input: params },
  }
}

/** The form keys an action's result assigns (`assignResult`: formKey -> result key, strings only). */
export function assignResult(
  field: Pick<ConfigAddonActionButtonField, 'assignResult'>,
  result: unknown,
): Record<string, string> {
  const patch: Record<string, string> = {}
  if (!field.assignResult || !isRecord(result)) return patch
  for (const [formKey, resultKey] of Object.entries(field.assignResult)) {
    const assigned = result[resultKey]
    if (typeof assigned === 'string') patch[formKey] = assigned
  }
  return patch
}

/** The success line of an action: `successMessage` with `{name}` filled from the result. */
export function formatSuccess(
  field: Pick<ConfigAddonActionButtonField, 'successMessage'>,
  result: unknown,
): string {
  if (!field.successMessage) return 'Done.'
  return field.successMessage.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = isRecord(result) ? result[k] : undefined
    return v === undefined ? '' : String(v)
  })
}

/** Whether a hydrated field is a button the engine can turn into a call. */
export function isActionField(
  field: ConfigFieldWithValue,
): field is ConfigFieldWithValue & ActionField {
  return field.type === 'addon-action-button' || field.type === 'device-action-button'
}
