/**
 * The colours and the whites a light is offered (planning#1422): one declaration for the web card and for the
 * hero's page parts. The colours are DATA sent to the device, never theme colours.
 */
import type { ColorStatus } from '../capabilities/color.cap.js'

export interface LightRgb {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** The white range offered, in kelvin. */
export const LIGHT_WHITE_MIN_K = 2700
export const LIGHT_WHITE_MAX_K = 6500
export const LIGHT_WHITE_STEP_K = 100

export const LIGHT_PALETTE: readonly LightRgb[] = [
  { r: 255, g: 179, b: 92 },
  { r: 255, g: 107, b: 107 },
  { r: 255, g: 154, b: 213 },
  { r: 178, g: 141, b: 255 },
  { r: 106, g: 168, b: 255 },
  { r: 95, g: 211, b: 181 },
  { r: 166, g: 227, b: 107 },
  { r: 255, g: 241, b: 199 },
]

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)))

/** A white temperature drawn as a colour, warm to cold. */
export function kelvinRgb(kelvin: number): LightRgb {
  const f = Math.max(
    0,
    Math.min(1, (kelvin - LIGHT_WHITE_MIN_K) / (LIGHT_WHITE_MAX_K - LIGHT_WHITE_MIN_K)),
  )
  return { r: 255, g: clampByte(200 + f * 45), b: clampByte(120 + f * 135) }
}

/** Hue 0..360, saturation and value 0..100, to 0..255 channels. */
export function hsvRgb(h: number, s: number, v: number): LightRgb {
  const sat = s / 100
  const val = v / 100
  const k = (n: number): number => (n + h / 60) % 6
  const f = (n: number): number => val - val * sat * Math.max(0, Math.min(k(n), 4 - k(n), 1))
  return { r: clampByte(f(5) * 255), g: clampByte(f(3) * 255), b: clampByte(f(1) * 255) }
}

/** Mireds (the cap's unit) to kelvin, and back. */
export const miredToKelvin = (mired: number): number => Math.round(1_000_000 / mired)
export const kelvinToMired = (kelvin: number): number => Math.round(1_000_000 / kelvin)

/** The white a `color` slice reports, in kelvin; `null` when it shows a colour or reports none. */
export function lightKelvinOf(color: ColorStatus | null | undefined): number | null {
  const mired = color?.mode === 'mired' ? color.colorTemperature : undefined
  return mired === undefined || mired <= 0 ? null : miredToKelvin(mired)
}

/** The colour a `color` slice shines with, whatever its mode; `null` when it reports none. */
export function lightColorOf(color: ColorStatus | null | undefined): LightRgb | null {
  if (color === null || color === undefined) return null
  if (color.mode === 'rgb') return color.rgb ?? null
  if (color.mode === 'hsv')
    return color.hsv === undefined ? null : hsvRgb(color.hsv.h, color.hsv.s, 100)
  const kelvin = lightKelvinOf(color)
  return kelvin === null ? null : kelvinRgb(kelvin)
}
