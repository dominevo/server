import {
  type DeviceErrorSeverity,
  type DeviceFault,
  type DeviceFaultType,
  englishLookup,
  ERROR_STATUS_COLD,
  type ErrorStatus,
  type Phrase,
  phraseText,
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
 * language: the label carries the English words. A rule's `words` is a phrase
 * under `provider-homematic:fault.<code>`, so the Italian is the addon catalog's
 * entry for the surface that can pick one.
 */

/** One fault the mapping can raise. */
export interface FaultRule {
  /** The code published on the cap. */
  readonly key: string
  readonly severity: DeviceErrorSeverity
  readonly words: Phrase
}

const SEVERITY_ORDER: Readonly<Record<DeviceErrorSeverity, number>> = { error: 0, warning: 1 }

export function toFault(rule: FaultRule): DeviceFault {
  return { code: rule.key, label: phraseText(rule.words, englishLookup), severity: rule.severity }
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
    words: {
      key: 'provider-homematic:fault.hb-rf-eth-connection',
      en: 'HB-RF-ETH connection lost',
    },
  },
  {
    key: 'low-voltage',
    severity: 'error',
    words: { key: 'provider-homematic:fault.low-voltage', en: 'CCU supply voltage low' },
  },
  {
    key: 'rfd-restart',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.rfd-restart', en: 'The radio service restarted' },
  },
  {
    key: 'regahss-restart',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.regahss-restart', en: 'The ReGa service restarted' },
  },
  {
    key: 'no-internet',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.no-internet', en: 'The CCU has no internet' },
  },
  {
    key: 'unclean-shutdown',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.unclean-shutdown', en: 'The CCU shut down uncleanly' },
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
  words: {
    key: 'provider-homematic:fault.radio-unreachable',
    en: 'Several radio devices became unreachable',
  },
}

/** No radio device event for too long (`homematic-radio-silent.ts`). */
export const RADIO_SILENT_FAULT: FaultRule = {
  key: 'radio-silent',
  severity: 'error',
  words: { key: 'provider-homematic:fault.radio-silent', en: 'No radio events received' },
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
    words: { key: 'provider-homematic:fault.UNREACH', en: 'Device unreachable' },
  },
  {
    key: 'STICKY_UNREACH',
    severity: 'warning',
    words: {
      key: 'provider-homematic:fault.STICKY_UNREACH',
      en: 'Device was unreachable (not acknowledged)',
    },
  },
  {
    key: 'LOW_BAT',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.LOW_BAT', en: 'Battery low' },
  },
  {
    key: 'LOWBAT',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.LOWBAT', en: 'Battery low' },
  },
  {
    key: 'CONFIG_PENDING',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.CONFIG_PENDING', en: 'Configuration pending' },
  },
  {
    key: 'DUTY_CYCLE',
    severity: 'warning',
    words: { key: 'provider-homematic:fault.DUTY_CYCLE', en: 'Radio duty cycle exhausted' },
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
    words: {
      key: 'provider-homematic:fault.deviceError',
      en: 'Device error: {name}',
      params: { name },
    },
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
 * A device's reading from its MAINTENANCE channel values (parameter -> value).
 * Until a service flag has a value the reading is UNKNOWN.
 */
export function maintenanceFaultReading(
  values: ReadonlyMap<string, HmValue>,
  now: number,
): ErrorStatus {
  const faults: DeviceFault[] = []
  let known = 0
  for (const [param, value] of values) {
    const rule = maintenanceRuleOf(param, value)
    if (rule === null) continue
    const on = truthy(value)
    if (on === null) continue
    known += 1
    if (on) faults.push(toFault(rule))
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
  return MAINTENANCE_FAULTS.map((rule) =>
    toFaultType(rule, ACKNOWLEDGEABLE_MAINTENANCE_FAULTS.has(rule.key)),
  )
}
