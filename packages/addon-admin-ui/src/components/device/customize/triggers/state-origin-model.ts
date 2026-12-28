/**
 * The two-state readings a link can start from (planning#1714): a contact that opens or
 * closes, a smoke or leak sensor, a plug that turns on. They are the true/false fields of the
 * capability vocabulary, with its own words for the two states, so a capability that gains such
 * a field is offered here with nothing to add. Left out: what every device says about itself
 * (online, asleep), and motion, which is a kind of source of its own.
 */
import {
  BASE_DEVICE_CAPS,
  CAP_VOCABULARY_BY_NAME,
  DIAGNOSTIC_CAPS,
  type LinkedTriggerSource,
  renderVocabPhrase,
  type ResolvedBooleanTrigger,
  type VocabLocale,
  vocabularyTriggersForDevice,
} from '@dominevo/types'

const MOTION_CAP = 'motion'
/** A door or a window is what a link most often starts from: its readings are listed first. */
const CONTACT_CAP = 'contact'

function isOffered(cap: string): boolean {
  return cap !== MOTION_CAP && !BASE_DEVICE_CAPS.has(cap) && !DIAGNOSTIC_CAPS.has(cap)
}

/** Every capability that gives a device a two-state reading a link can start from. */
export const STATE_CAPS: readonly string[] = Object.entries(CAP_VOCABULARY_BY_NAME).flatMap(
  ([cap, entry]) =>
    isOffered(cap) &&
    entry?.scope === 'device' &&
    entry.state?.some((s) => s.kind === 'boolean') === true
      ? [cap]
      : [],
)

/** A field of a device turning true, or turning false. */
export interface StateOrigin {
  readonly cap: string
  readonly field: string
  readonly becomes: boolean
}

/** The device a reading is worded for: its type and role choose the words. */
export interface StateOriginDevice {
  readonly name: string
  readonly type: string | null
  readonly role: string | null
}

export interface StateOriginOption {
  readonly id: string
  readonly origin: StateOrigin
  /** "When Front door opens", as the vocabulary says it. */
  readonly text: string
}

export function stateOriginId({ cap, field, becomes }: StateOrigin): string {
  return `${cap}.${field}=${String(becomes)}`
}

function readingsOf(
  caps: readonly string[],
  device: StateOriginDevice,
): readonly ResolvedBooleanTrigger[] {
  return vocabularyTriggersForDevice(
    caps.filter(isOffered),
    device.type ?? undefined,
    device.role,
  ).flatMap((trigger) => (trigger.kind === 'boolean' ? [trigger] : []))
}

function optionsOf(
  reading: ResolvedBooleanTrigger,
  device: StateOriginDevice,
  locale: VocabLocale,
): readonly StateOriginOption[] {
  return [true, false].map((becomes) => {
    const origin: StateOrigin = { cap: reading.cap, field: reading.field, becomes }
    const phrase = becomes ? reading.whenTrue : reading.whenFalse
    return {
      id: stateOriginId(origin),
      origin,
      text: renderVocabPhrase(phrase, locale, { device: device.name }),
    }
  })
}

/** Both edges of every two-state reading of a device that binds `caps`; a contact first. */
export function stateOriginOptions(
  caps: readonly string[],
  device: StateOriginDevice,
  locale: VocabLocale,
): readonly StateOriginOption[] {
  const readings = readingsOf(caps, device)
  return [
    ...readings.filter((r) => r.cap === CONTACT_CAP),
    ...readings.filter((r) => r.cap !== CONTACT_CAP),
  ].flatMap((reading) => optionsOf(reading, device, locale))
}

/** The words of one stored reading, or null when the vocabulary does not have it. */
export function stateOriginText(
  origin: StateOrigin,
  device: StateOriginDevice,
  locale: VocabLocale,
): string | null {
  const id = stateOriginId(origin)
  return stateOriginOptions([origin.cap], device, locale).find((o) => o.id === id)?.text ?? null
}

/** The two-state reading a stored source starts from, or null when it is anything else. */
export function stateOriginOf(source: LinkedTriggerSource): StateOrigin | null {
  if (source.kind !== 'device-becomes' || typeof source.becomes !== 'boolean') return null
  const { cap, fieldPath: field, becomes } = source
  const known = CAP_VOCABULARY_BY_NAME[cap]?.state?.some(
    (s) => s.kind === 'boolean' && s.field === field,
  )
  return known === true && isOffered(cap) ? { cap, field, becomes } : null
}

export function stateSourceOf(deviceId: number, origin: StateOrigin): LinkedTriggerSource {
  return {
    kind: 'device-becomes',
    deviceId,
    cap: origin.cap,
    fieldPath: origin.field,
    becomes: origin.becomes,
  }
}
