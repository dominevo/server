/**
 * CCU system variables as devices (planning#970, phase 1, read-only): which
 * variables the operator picked, what kind of reading each one is, and the
 * value it carries. Pure: no facade, no kernel.
 *
 * - `LOGIC` -> a binary sensor; `FLOAT` / `INTEGER` -> a numeric sensor;
 *   `LIST` (an enum: the value is an index into `valueList`) and `STRING` -> a
 *   text state (`enum-sensor`).
 * - `ALARM` variables stay with the gateway's fault path (`alarmFaultCandidates`);
 *   they are never offered and never become a device.
 * - An internal variable is never offered: the CCU keeps those for itself.
 */
import type { HmSysVar, HmValue } from 'nodehomematic'

export type SysVarKind = 'binary' | 'numeric' | 'enum' | 'text'

/** The device id of a variable is the CCU's own `ise_id` (`HmSysVar.id`); see {@link sysVarStableSuffix}. */
export function sysVarStableSuffix(variable: Pick<HmSysVar, 'id'>): string {
  return `sysvar-${variable.id}`
}

/** What a variable becomes, or `null` for one that is never a device (ALARM, or a type nothing reads). */
export function sysVarKind(variable: Pick<HmSysVar, 'type' | 'valueList'>): SysVarKind | null {
  switch (variable.type.toUpperCase()) {
    case 'LOGIC':
      return 'binary'
    case 'FLOAT':
    case 'INTEGER':
      return 'numeric'
    case 'LIST':
      return variable.valueList !== undefined && variable.valueList.length > 0 ? 'enum' : null
    case 'STRING':
      return 'text'
    default:
      return null
  }
}

/** Visible, non-internal variables that can become a device: what the operator may pick from. */
export function offerableSysVars(vars: readonly HmSysVar[]): readonly HmSysVar[] {
  return vars.filter((variable) => !variable.isInternal && sysVarKind(variable) !== null)
}

/** The names offered to the operator, sorted, one per variable. */
export function sysVarCatalog(vars: readonly HmSysVar[]): readonly string[] {
  return [...new Set(offerableSysVars(vars).map((variable) => variable.name))].toSorted((a, b) =>
    a.localeCompare(b),
  )
}

/** The picked variables that exist now. A pick naming no variable yields nothing. */
export function pickedSysVars(
  vars: readonly HmSysVar[],
  picks: readonly string[],
): readonly HmSysVar[] {
  if (picks.length === 0) return []
  const wanted = new Set(picks)
  return offerableSysVars(vars).filter((variable) => wanted.has(variable.name))
}

/** The enum label of a `LIST` value (an index), or its raw text when the index names no entry. */
export function enumLabel(variable: Pick<HmSysVar, 'valueList'>, value: HmValue): string {
  if (typeof value === 'number' && variable.valueList !== undefined) {
    const label = variable.valueList[value]
    if (label !== undefined) return label
  }
  return String(value)
}

/** The reading a variable's current value stands for, per kind; `null` when the value does not fit its kind. */
export type SysVarReading =
  | { readonly kind: 'binary'; readonly on: boolean }
  | { readonly kind: 'numeric'; readonly value: number }
  | { readonly kind: 'enum' | 'text'; readonly value: string }

export function sysVarReading(variable: HmSysVar): SysVarReading | null {
  const kind = sysVarKind(variable)
  const value = variable.value
  switch (kind) {
    case 'binary':
      return typeof value === 'boolean' ? { kind, on: value } : null
    case 'numeric':
      return typeof value === 'number' && Number.isFinite(value) ? { kind, value } : null
    case 'enum':
      return value === null || value === undefined
        ? null
        : { kind, value: enumLabel(variable, value) }
    case 'text':
      return value === null || value === undefined ? null : { kind, value: String(value) }
    default:
      return null
  }
}
