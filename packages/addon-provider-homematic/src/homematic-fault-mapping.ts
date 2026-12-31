import {
  type DeviceErrorSeverity,
  type DeviceFault,
  type DeviceFaultType,
  ERROR_STATUS_COLD,
  type ErrorStatus,
  keyedLabel,
  type Phrase,
  PROVIDER_LABELS,
} from '@dominevo/types'
import type { HmSysVar, HmValue } from 'nodehomematic'

/**
 * PURE mapping of what a CCU reports as faulty to `error` cap readings, with no
 * session and no I/O: the WatchDog system variables of the box, and the
 * MAINTENANCE service flags of one device.
 *
 * A reading is UNKNOWN (`active: null`, the cold slice) until the CCU has said
 * something about the flags; "no fault" is only ever written from a value that
 * was read (D315, D393).
 *
 * The cap's `label` is a plain string and the server has no per-operator
 * language: the label carries the English words, and `labelKey` names the
 * `vocab` catalog text a notification words it from in the recipient's language
 * (`PROVIDER_LABELS.hm*`).
 */

/** One fault the mapping can raise. */
export interface FaultRule {
  /** The code published on the cap. */
  readonly key: string
  readonly severity: DeviceErrorSeverity
  readonly words: Phrase
  /** The same words naming a device (`{device}: ...`), for a message about a device that is not adopted. */
  readonly named?: Phrase
  /** The same words for a CCU-level message (`CCU: ...`). */
  readonly ccu?: Phrase
  /** The flag says no more than "not reachable" ({@link DeviceFault.statesReachability}). */
  readonly statesReachability?: boolean
}

const SEVERITY_ORDER: Readonly<Record<DeviceErrorSeverity, number>> = { error: 0, warning: 1 }

/** The text parameters of a phrase: every Homematic phrase takes plain strings only. */
export function plainParams(phrase: Phrase): Readonly<Record<string, string>> | undefined {
  if (phrase.params === undefined) return undefined
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(phrase.params)) {
    if (typeof value === 'string') out[name] = value
  }
  return out
}

export function toFault(rule: FaultRule): DeviceFault {
  return {
    code: rule.key,
    ...keyedLabel(rule.words, plainParams(rule.words)),
    severity: rule.severity,
    ...(rule.statesReachability === true ? { statesReachability: true } : {}),
  }
}

/** Errors first, then warnings; the order inside a tier is the rule order. */
function rank(faults: readonly DeviceFault[]): DeviceFault[] {
  return [...faults].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
}

function reading(faults: readonly DeviceFault[], now: number): ErrorStatus {
  const ranked = rank(faults)
  const principal = ranked[0]
  if (principal === undefined) {
    return { ...ERROR_STATUS_COLD, active: false, faults: [], lastFetchedAt: now }
  }
  return {
    active: true,
    code: principal.code,
    label: principal.label,
    severity: principal.severity,
    since: null,
    faults: ranked,
    lastFetchedAt: now,
  }
}

function unknown(now: number): ErrorStatus {
  return { ...ERROR_STATUS_COLD, lastFetchedAt: now }
}

/** A reading from a known list of faults (empty is "fine"). */
export function faultListReading(faults: readonly DeviceFault[], now: number): ErrorStatus {
  return reading(faults, now)
}

/** The UNKNOWN reading: no source has answered. */
export function unknownReading(now: number): ErrorStatus {
  return unknown(now)
}

/** A LOGIC value as the CCU hands it over: a boolean, 0/1, or its text. `null` is unread. */
function truthy(value: HmValue): boolean | null {
  if (value === null) return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const text = value.trim().toLowerCase()
  return text === 'true' || text === '1' || text === 'on' || text === 'yes'
}

// ── the CCU box: WatchDog system variables ─────────────────────────────

/**
 * WatchDog is part of RaspberryMatic / OpenCCU itself (since 3.59.6): it creates
 * an alarm system variable named "WatchDog: <alarm>" the first time that alarm
 * fires. The older "SV WatchDog: <alarm>" spelling is accepted too. The alarm
 * keys in {@link WATCHDOG_FAULTS} are not verified against real names, so a
 * WatchDog-prefixed variable that matches no rule is reported to the caller.
 */
const WATCHDOG_PREFIX = /^(?:sv\s*)?watchdog\s*:\s*/i

export const WATCHDOG_FAULTS: readonly FaultRule[] = [
  {
    key: 'hb-rf-eth-connection',
    severity: 'error',
    words: PROVIDER_LABELS.hmEthConnection,
  },
  {
    key: 'low-voltage',
    severity: 'error',
    words: PROVIDER_LABELS.hmLowVoltage,
  },
  {
    key: 'rfd-restart',
    severity: 'warning',
    words: PROVIDER_LABELS.hmRfdRestart,
  },
  {
    key: 'regahss-restart',
    severity: 'warning',
    words: PROVIDER_LABELS.hmRegaRestart,
  },
  {
    key: 'no-internet',
    severity: 'warning',
    words: PROVIDER_LABELS.hmNoInternet,
  },
  {
    key: 'unclean-shutdown',
    severity: 'warning',
    words: PROVIDER_LABELS.hmUncleanShutdown,
  },
]

/** Which WatchDog fault a system variable is, or `null` when it is not one of them. */
export function watchdogRuleOf(name: string): FaultRule | null {
  const key = name.trim().replace(WATCHDOG_PREFIX, '').trim().toLowerCase()
  return WATCHDOG_FAULTS.find((rule) => rule.key === key) ?? null
}

/** Whether a gateway fault code is one of the WatchDog alarm keys (the only ones an operator can reset). */
export function isWatchdogKey(key: string): boolean {
  return WATCHDOG_FAULTS.some((rule) => rule.key === key)
}

/** The system variable's real name for a WatchDog alarm key, or `null` when the CCU has none. */
export function watchdogVariableName(vars: readonly HmSysVar[], key: string): string | null {
  const found = vars.find((variable) => watchdogRuleOf(variable.name)?.key === key)
  return found?.name ?? null
}

/**
 * The gateway's reading from a system-variable snapshot. No WatchDog variable
 * with a value (no snapshot, no credentials, the add-on not installed) is
 * UNKNOWN, never "no fault".
 */
export function watchdogFaultReading(
  vars: readonly HmSysVar[],
  now: number,
  onUnmatched?: (name: string) => void,
): ErrorStatus {
  const faults: DeviceFault[] = []
  let known = 0
  for (const variable of vars) {
    const rule = watchdogRuleOf(variable.name)
    if (rule === null) {
      if (onUnmatched !== undefined && WATCHDOG_PREFIX.test(variable.name.trim())) {
        onUnmatched(variable.name)
      }
      continue
    }
    const on = truthy(variable.value)
    if (on === null) continue
    known += 1
    if (on) faults.push(toFault(rule))
  }
  if (known === 0) return unknown(now)
  return reading(faults, now)
}

// ── the gateway's own derived faults and the merge of every source ─────

/** Several HmIP-RF devices went unreachable together (`homematic-radio-unreachable.ts`). */
export const RADIO_UNREACHABLE_FAULT: FaultRule = {
  key: 'radio-unreachable',
  severity: 'error',
  words: PROVIDER_LABELS.hmRadioUnreachable,
}

/** No radio device event for too long (`homematic-radio-silent.ts`). */
export const RADIO_SILENT_FAULT: FaultRule = {
  key: 'radio-silent',
  severity: 'error',
  words: PROVIDER_LABELS.hmRadioSilent,
}

/** A reading for one rule: raised, fine, or unknown (`null`). */
export function ruleReading(rule: FaultRule, active: boolean | null, now: number): ErrorStatus {
  if (active === null) return unknown(now)
  return reading(active ? [toFault(rule)] : [], now)
}

/**
 * Merge the readings of several sources. A fault from any source is active
 * (one entry per code); unknown from every source is unknown; a source that
 * reads "fine" beside one that is unknown is fine.
 */
export function mergeFaultReadings(readings: readonly ErrorStatus[], now: number): ErrorStatus {
  const byCode = new Map<string, DeviceFault>()
  let known = 0
  for (const item of readings) {
    if (item.active === null) continue
    known += 1
    for (const fault of item.faults ?? []) byCode.set(fault.code, fault)
  }
  if (known === 0) return unknown(now)
  return reading([...byCode.values()], now)
}

// ── a device: MAINTENANCE service flags ─────────────────────────────────

const MAINTENANCE_FAULTS: readonly FaultRule[] = [
  {
    key: 'UNREACH',
    severity: 'error',
    statesReachability: true,
    words: PROVIDER_LABELS.hmUnreach,
    named: PROVIDER_LABELS.hmUnreachNamed,
    ccu: PROVIDER_LABELS.hmUnreachCcu,
  },
  {
    key: 'STICKY_UNREACH',
    severity: 'warning',
    words: PROVIDER_LABELS.hmStickyUnreach,
    named: PROVIDER_LABELS.hmStickyUnreachNamed,
    ccu: PROVIDER_LABELS.hmStickyUnreachCcu,
  },
  {
    key: 'LOW_BAT',
    severity: 'warning',
    words: PROVIDER_LABELS.hmLowBat,
    named: PROVIDER_LABELS.hmLowBatNamed,
    ccu: PROVIDER_LABELS.hmLowBatCcu,
  },
  {
    key: 'LOWBAT',
    severity: 'warning',
    words: PROVIDER_LABELS.hmLowBat,
    named: PROVIDER_LABELS.hmLowBatNamed,
    ccu: PROVIDER_LABELS.hmLowBatCcu,
  },
  {
    key: 'CONFIG_PENDING',
    severity: 'warning',
    words: PROVIDER_LABELS.hmConfigPending,
    named: PROVIDER_LABELS.hmConfigPendingNamed,
    ccu: PROVIDER_LABELS.hmConfigPendingCcu,
  },
  {
    key: 'DUTY_CYCLE',
    severity: 'warning',
    words: PROVIDER_LABELS.hmDutyCycle,
    named: PROVIDER_LABELS.hmDutyCycleNamed,
    ccu: PROVIDER_LABELS.hmDutyCycleCcu,
  },
]

/**
 * The maintenance faults the CCU keeps as a service message an operator can
 * confirm (the sticky and battery ones). UNREACH, CONFIG_PENDING and DUTY_CYCLE
 * clear on their own, so no Confirm button is offered for them.
 */
const ACKNOWLEDGEABLE_MAINTENANCE_FAULTS: ReadonlySet<string> = new Set([
  'STICKY_UNREACH',
  'LOW_BAT',
  'LOWBAT',
])

/** Every `ERROR_*` boolean flag the device raises is its own fault (overheat, overload, jammed…). */
function errorFlagRule(param: string): FaultRule {
  const name = param.slice('ERROR_'.length).toLowerCase().replace(/_/g, ' ')
  return {
    key: param,
    severity: 'error',
    words: { ...PROVIDER_LABELS.hmDeviceError, params: { name } },
    named: { ...PROVIDER_LABELS.hmDeviceErrorNamed, params: { name } },
    ccu: { ...PROVIDER_LABELS.hmDeviceErrorCcu, params: { name } },
  }
}

export function maintenanceRuleOf(param: string, value: HmValue): FaultRule | null {
  const upper = param.toUpperCase()
  const fixed = MAINTENANCE_FAULTS.find((rule) => rule.key === upper)
  if (fixed !== undefined) return fixed
  // ERROR_CODE and the like are numbers, not flags: only a boolean is a fault here
  if (upper.startsWith('ERROR_') && typeof value === 'boolean') return errorFlagRule(upper)
  return null
}

/**
 * The low-battery flags. The battery cap already reports them as battery state
 * (`device-battery-low`), so the device's `error` cap does not raise them: one
 * low battery is notified once. The CCU fault listing still shows them.
 */
export const BATTERY_FAULT_KEYS: ReadonlySet<string> = new Set(['LOW_BAT', 'LOWBAT'])

/**
 * A device's reading from its MAINTENANCE channel values (parameter -> value).
 * Until a service flag has a value the reading is UNKNOWN.
 */
export function maintenanceFaultReading(
  values: ReadonlyMap<string, HmValue>,
  now: number,
): ErrorStatus {
  return readMaintenance(values, now, new Set())
}

/**
 * The reading the device's `error` cap publishes: `maintenanceFaultReading`
 * without the battery flags. A battery flag still counts as a known flag, so a
 * low-battery fault raised earlier is cleared by the next publish.
 *
 * `raised` is what the cap shows now: a flag that is no longer known (`null`)
 * keeps its fault, which only a flag that reads off may clear.
 */
export function deviceFaultReading(
  values: ReadonlyMap<string, HmValue>,
  now: number,
  raised: readonly DeviceFault[] = [],
): ErrorStatus {
  return readMaintenance(values, now, BATTERY_FAULT_KEYS, raised)
}

function readMaintenance(
  values: ReadonlyMap<string, HmValue>,
  now: number,
  omit: ReadonlySet<string>,
  raised: readonly DeviceFault[] = [],
): ErrorStatus {
  const faults: DeviceFault[] = []
  let known = 0
  for (const [param, value] of values) {
    const kept = value === null && raised.some((fault) => fault.code === param.toUpperCase())
    const rule = maintenanceRuleOf(param, kept ? true : value)
    if (rule === null) continue
    const on = kept || truthy(value)
    if (on === null) continue
    known += 1
    if (on && !omit.has(rule.key)) faults.push(toFault(rule))
  }
  if (known === 0) return unknown(now)
  return reading(faults, now)
}

// ── the declared fault catalogs (`error.listFaultTypes`) ───────────────

/** A catalog entry: the fault, plus whether a CCU write can clear it (`error.acknowledgeFault`). */
function toFaultType(rule: FaultRule, acknowledgeable: boolean): DeviceFaultType {
  return { ...toFault(rule), acknowledgeable }
}

/** The faults the CCU box can raise: its WatchDog variables, each cleared by writing its variable. */
export function watchdogFaultTypes(): DeviceFaultType[] {
  return WATCHDOG_FAULTS.map((rule) => toFaultType(rule, true))
}

/** Every fault the gateway can raise: WatchDog's plus the two derived from radio behaviour. */
export function gatewayFaultTypes(): DeviceFaultType[] {
  return [
    ...watchdogFaultTypes(),
    toFaultType(RADIO_UNREACHABLE_FAULT, false),
    toFaultType(RADIO_SILENT_FAULT, false),
  ]
}

/**
 * The faults a device's MAINTENANCE channel can raise, by their fixed flags.
 * The per-model `ERROR_*` flags are discovered from the channel, so they are
 * published when raised but not listed here.
 */
export function maintenanceFaultTypes(): DeviceFaultType[] {
  return MAINTENANCE_FAULTS.filter((rule) => !BATTERY_FAULT_KEYS.has(rule.key)).map((rule) =>
    toFaultType(rule, ACKNOWLEDGEABLE_MAINTENANCE_FAULTS.has(rule.key)),
  )
}
