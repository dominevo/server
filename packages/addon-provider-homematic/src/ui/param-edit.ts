import type { ConfigParam, ConfigValue, ValueParam } from '../ccu/ccu-schemas.js'

/** The value an edit field holds, turned back into what the CCU takes; `undefined` = not a valid value yet. */
export function parseEdit(param: ConfigParam, raw: string | boolean): ConfigValue | undefined {
  if (typeof raw === 'boolean') return raw
  if (param.type === 'INTEGER' || param.type === 'FLOAT') {
    if (raw.trim() === '') return undefined
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return raw
}

/**
 * A VALUES enum arrives as its index; the edit field works on the label.
 * Returns the parameter with its value turned into the label it stands for.
 */
export function asEditable(param: ValueParam): ValueParam {
  if (param.type !== 'ENUM' || param.valueList === null || typeof param.value !== 'number') {
    return param
  }
  return { ...param, value: param.valueList[param.value] ?? null }
}

/** What the CCU takes for an edited value; an enum label goes back to its index. */
export function parseValueEdit(param: ValueParam, raw: string | boolean): ConfigValue | undefined {
  if (param.type === 'ENUM' && param.valueList !== null && typeof raw === 'string') {
    const index = param.valueList.indexOf(raw)
    return index < 0 ? undefined : index
  }
  return parseEdit(param, raw)
}
