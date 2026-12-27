/**
 * The per-mode "lock it again every N minutes" lists (D1296), as pure functions: one lock's
 * edit, the lookup, and the comparison a client's "did it land" check needs. No I/O, no clock.
 */
import type { AlarmArmMode } from '../capabilities/alarm-panel.cap.js'
import {
  NC_ALARM_NONBLOCKING_MAX,
  type NcAlarmModeRelocks,
  type NcAlarmRelockEveryEdit,
} from '../capabilities/notification-rules.cap.js'

export type NcAlarmRelockEditResult =
  | { readonly kind: 'applied'; readonly lists: NcAlarmModeRelocks[]; readonly changed: boolean }
  | {
      readonly kind: 'refused'
      readonly reason: 'list-full'
      readonly mode: AlarmArmMode
      readonly max: number
    }

/** Deep copy: the lists and the entries are new objects. */
export function cloneRelockEvery(lists: readonly NcAlarmModeRelocks[]): NcAlarmModeRelocks[] {
  return lists.map((l) => ({ mode: l.mode, locks: l.locks.map((e) => ({ ...e })) }))
}

/** The interval of one lock in one mode, or `null` when it has none. */
export function alarmRelockMinutes(
  lists: readonly NcAlarmModeRelocks[] | undefined,
  mode: AlarmArmMode,
  deviceId: number,
): number | null {
  const list = lists?.find((l) => l.mode === mode)
  return list?.locks.find((e) => e.deviceId === deviceId)?.minutes ?? null
}

/**
 * Set ONE lock's interval in ONE mode, or take it off with `minutes: null`. A no-op answers
 * `changed: false`; an add to a full list is REFUSED by reason; an emptied list drops its entry.
 */
export function applyRelockEveryEdit(
  lists: readonly NcAlarmModeRelocks[],
  edit: NcAlarmRelockEveryEdit,
): NcAlarmRelockEditResult {
  const copy = cloneRelockEvery(lists)
  const held = alarmRelockMinutes(lists, edit.mode, edit.deviceId)
  if (held === edit.minutes) return { kind: 'applied', lists: copy, changed: false }
  const current = copy.find((l) => l.mode === edit.mode)?.locks ?? []
  if (held === null && current.length >= NC_ALARM_NONBLOCKING_MAX) {
    return { kind: 'refused', reason: 'list-full', mode: edit.mode, max: NC_ALARM_NONBLOCKING_MAX }
  }
  const { deviceId, minutes } = edit
  const locks =
    minutes === null
      ? current.filter((e) => e.deviceId !== deviceId)
      : held === null
        ? [...current, { deviceId, minutes }]
        : current.map((e) => (e.deviceId === deviceId ? { deviceId, minutes } : e))
  const next: NcAlarmModeRelocks = { mode: edit.mode, locks }
  const replaced = copy.some((l) => l.mode === edit.mode)
    ? copy.map((l) => (l.mode === edit.mode ? next : l))
    : [...copy, next]
  return { kind: 'applied', lists: replaced.filter((l) => l.locks.length > 0), changed: true }
}

/** Same intervals for the same locks in the same modes, whatever the order. */
export function sameRelockEvery(
  a: readonly NcAlarmModeRelocks[],
  b: readonly NcAlarmModeRelocks[],
): boolean {
  const flat = (lists: readonly NcAlarmModeRelocks[]): ReadonlySet<string> =>
    new Set(lists.flatMap((l) => l.locks.map((e) => `${l.mode}:${e.deviceId}:${e.minutes}`)))
  const fa = flat(a)
  const fb = flat(b)
  return fa.size === fb.size && [...fa].every((key) => fb.has(key))
}
