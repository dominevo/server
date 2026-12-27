/**
 * weather-format — the weather's numbers and moments as text. Pure: the locale and the time zone are parameters.
 *
 * The app has no choice of units, so the metric ones are used. A value the source did not give is a dash, never a zero.
 * An hour is an instant told in the zone of its place; a day is a date and is never moved into a zone.
 */
import { tryConvertUnit } from '@dominevo/types/units-lean'
import { dateFormat } from './calendar-format.js'

/** The same dash the kit's `StatTile` draws. */
export const MISSING = '—'

const numbers = new Map<string, Intl.NumberFormat>()

function number(value: number, locale: string, digits = 0): string {
  const key = `${locale}|${digits}`
  let fmt = numbers.get(key)
  if (fmt === undefined) {
    fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: digits })
    numbers.set(key, fmt)
  }
  const scale = 10 ** digits
  // Rounded here first: a small negative number would otherwise be written "-0".
  return fmt.format(Math.round(value * scale) / scale + 0)
}

/** With the real minus sign, as wide as a digit, so a column of temperatures stays in line. */
export function degrees(celsius: number | null, locale: string): string {
  return celsius === null ? MISSING : `${number(celsius, locale).replace('-', '\u2212')}°`
}

export function percent(value: number | null, locale: string): string {
  return value === null ? MISSING : `${number(value, locale)} %`
}

/** A plain number (the UV index), or `null` so that its tile draws the dash. */
export function whole(value: number | null, locale: string): string | null {
  return value === null ? null : number(value, locale)
}

/** `6,2 mm`; `null` when the source gives no amount. */
export function amountLabel(millimetres: number | null, locale: string): string | null {
  return millimetres === null ? null : `${number(millimetres, locale, 1)} mm`
}

/** The hub stores metres per second; `null` when the source does not say. */
export function windKmhValue(metresPerSecond: number | null, locale: string): string | null {
  const kmh = metresPerSecond === null ? null : tryConvertUnit(metresPerSecond, 'm/s', 'km/h')
  return kmh === null || kmh === undefined ? null : number(kmh, locale)
}

export function windKmh(metresPerSecond: number | null, locale: string): string {
  return windKmhValue(metresPerSecond, locale) ?? MISSING
}

/** `16:00`, `4:00 PM`. */
export function timeInZone(ms: number, locale: string, timeZone: string): string {
  return dateFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(ms)
}

/** `16`, `4 PM`: an hour inside a sentence or over a narrow column. */
export function hourInZone(ms: number, locale: string, timeZone: string): string {
  return dateFormat(locale, { hour: 'numeric', timeZone }).format(ms)
}

function capitalised(text: string, locale: string): string {
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
}

/** `Lunedì 14 dicembre`. */
export function dateTitle(date: string, locale: string): string {
  return capitalised(
    dateFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
      Date.parse(date),
    ),
    locale,
  )
}

/** `mar 15`. */
export function shortDateTitle(date: string, locale: string): string {
  return dateFormat(locale, { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    Date.parse(date),
  )
}
