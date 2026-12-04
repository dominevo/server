import type { ValueParam } from '../ccu/ccu-schemas.js'
import { asEditable } from './param-edit.js'

export { asEditable, parseValueEdit } from './param-edit.js'

/** The value as the operator reads it: the enum label, the unit, or `null` when there is none. */
export function valueText(param: ValueParam): string | null {
  if (!param.readable || param.value === null) return null
  if (typeof param.value === 'boolean') return null
  const shown = asEditable(param).value
  if (shown === null) return null
  return param.unit === null || param.unit === '' ? String(shown) : `${String(shown)} ${param.unit}`
}
