/**
 * The device ids an automation template instance stores in its VALUES (planning#1464),
 * found and re-pointed by the input kind that declares them: a `device` input holds an
 * id or a list, a `device-state` input a `device-is` leaf without its kind, a `condition`
 * or `entries` input automation elements verbatim, a `group` input rows of the same.
 * Other kinds (numbers, text, actions, windows) never name a device.
 */
import { type DeviceIdWalk, mapDeviceIds } from '../automation/device-ids.js'
import type { TemplateInputValues } from '../automation/template-link.js'
import type { TemplateInput, TemplateRowInput } from './automation-template.js'

type Inputs = readonly (TemplateInput | TemplateRowInput)[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function mapValue(
  input: TemplateInput | TemplateRowInput,
  value: unknown,
  map: (id: number) => number,
): DeviceIdWalk {
  switch (input.kind) {
    case 'device': {
      if (typeof value === 'number') {
        const to = map(value)
        return { value: to, changed: to !== value }
      }
      if (Array.isArray(value)) {
        const mapped = value.map((id) => (typeof id === 'number' ? map(id) : id))
        const changed = mapped.some((id, index) => id !== value[index])
        return { value: changed ? [...new Set(mapped)] : value, changed }
      }
      return { value, changed: false }
    }
    case 'device-state': {
      const named = isRecord(value) ? value['deviceId'] : undefined
      if (!isRecord(value) || typeof named !== 'number') return { value, changed: false }
      const to = map(named)
      return { value: { ...value, deviceId: to }, changed: to !== named }
    }
    case 'condition':
    case 'entries':
      return mapDeviceIds(value, map)
    case 'group': {
      if (!Array.isArray(value)) return { value, changed: false }
      const rows = value.map((row) => mapValues(input.inputs, row, map))
      return { value: rows.map((r) => r.value), changed: rows.some((r) => r.changed) }
    }
    default:
      return { value, changed: false }
  }
}

function mapValues(inputs: Inputs, values: unknown, map: (id: number) => number): DeviceIdWalk {
  if (!isRecord(values)) return { value: values, changed: false }
  const out: Record<string, unknown> = { ...values }
  let changed = false
  for (const input of inputs) {
    if (!(input.key in values)) continue
    const walked = mapValue(input, values[input.key], map)
    out[input.key] = walked.value
    changed = changed || walked.changed
  }
  return { value: out, changed }
}

/** An instance's values with `map` applied to every device id its inputs hold. */
export function mapTemplateValueDevices(
  inputs: Inputs,
  values: TemplateInputValues,
  map: (id: number) => number,
): { readonly values: Record<string, unknown>; readonly changed: boolean } {
  const walked = mapValues(inputs, values, map)
  return {
    values: isRecord(walked.value) ? walked.value : {},
    changed: walked.changed,
  }
}

/** Every device id an instance's values name, each once. */
export function templateValueDeviceIds(
  inputs: Inputs,
  values: TemplateInputValues,
): readonly number[] {
  const seen = new Set<number>()
  mapValues(inputs, values, (id) => {
    seen.add(id)
    return id
  })
  return [...seen]
}
