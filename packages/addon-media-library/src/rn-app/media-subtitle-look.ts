/**
 * media-subtitle-look — the five ready looks of the subtitles the app draws, what can be changed in
 * one, and their colours. The colours are picture data (they lie on a film, whatever the theme), so
 * they are kept here and are not theme tokens.
 */
import type { MediaSubtitleLook } from '@dominevo/types'

export type SubtitleLook = MediaSubtitleLook
export type SubtitlePreset = SubtitleLook['preset']
export type SubtitleColour = SubtitleLook['colour']
export type SubtitleOutline = SubtitleLook['outline']

export const SUBTITLE_PRESET_IDS = [
  'classic',
  'box',
  'yellow',
  'contrast',
  'soft',
] as const satisfies readonly SubtitlePreset[]
export const SUBTITLE_COLOUR_IDS = [
  'white',
  'yellow',
  'cyan',
  'green',
  'grey',
] as const satisfies readonly SubtitleColour[]
export const SUBTITLE_OUTLINE_IDS = [
  'none',
  'soft',
  'normal',
  'strong',
] as const satisfies readonly SubtitleOutline[]

export const SUBTITLE_COLOURS: Readonly<Record<SubtitleColour, string>> = {
  white: '#ffffff', // ui-check-ok: picture data
  yellow: '#ffe14d', // ui-check-ok: picture data
  cyan: '#8ee6ff', // ui-check-ok: picture data
  green: '#9dff9d', // ui-check-ok: picture data
  grey: '#d0d0d0', // ui-check-ok: picture data
}
/** The outline, the shadow and the box behind the text. */
export const SUBTITLE_INK = '#000000' // ui-check-ok: picture data
/** The sunset the previews are drawn on: sky from the top, sun, two hills. */
export const SUBTITLE_SCENE = {
  sky: ['#3c5f8d', '#d99a6c', '#e9c48f'], // ui-check-ok: picture data
  skyStops: [0, 0.62, 1],
  sun: '#ffe9b8', // ui-check-ok: picture data
  hillNear: '#2f4536', // ui-check-ok: picture data
  hillFar: '#22352b', // ui-check-ok: picture data
} as const

export const SUBTITLE_WEIGHT: Readonly<Record<SubtitlePreset, '500' | '600' | '800'>> = {
  classic: '600',
  box: '600',
  yellow: '600',
  contrast: '800',
  soft: '500',
}

export const SUBTITLE_SIZE_RANGE = { min: 50, max: 175, step: 5 } as const
export const SUBTITLE_HEIGHT_RANGE = { min: 0, max: 30, step: 1 } as const
export const SUBTITLE_BACKGROUND_RANGE = { min: 0, max: 100, step: 5 } as const

const BASE = { size: 100, height: 8 } as const

export const SUBTITLE_PRESETS: Readonly<Record<SubtitlePreset, SubtitleLook>> = {
  classic: { preset: 'classic', ...BASE, colour: 'white', outline: 'normal', background: 0 },
  box: { preset: 'box', ...BASE, colour: 'white', outline: 'normal', background: 75 },
  yellow: { preset: 'yellow', ...BASE, colour: 'yellow', outline: 'normal', background: 0 },
  contrast: { preset: 'contrast', ...BASE, colour: 'white', outline: 'strong', background: 100 },
  soft: { preset: 'soft', ...BASE, colour: 'grey', outline: 'soft', background: 0 },
}

export const DEFAULT_SUBTITLE_LOOK: SubtitleLook = SUBTITLE_PRESETS.classic

export function isSameLook(a: SubtitleLook, b: SubtitleLook): boolean {
  return (
    a.preset === b.preset &&
    a.size === b.size &&
    a.colour === b.colour &&
    a.height === b.height &&
    a.outline === b.outline &&
    a.background === b.background
  )
}

/** Something was changed in the ready look. */
export function isCustomised(look: SubtitleLook): boolean {
  return !isSameLook(look, SUBTITLE_PRESETS[look.preset])
}

const within = (v: unknown, { min, max }: { min: number; max: number }): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** A look read at a boundary (the hub's answer, the device's store); `null` when it is none. */
export function parseSubtitleLook(raw: unknown): SubtitleLook | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o: Partial<Record<keyof SubtitleLook, unknown>> = raw
  const preset = SUBTITLE_PRESET_IDS.find((id) => id === o.preset)
  const colour = SUBTITLE_COLOUR_IDS.find((id) => id === o.colour)
  const outline = SUBTITLE_OUTLINE_IDS.find((id) => id === o.outline)
  const { size, height, background } = o
  if (preset === undefined || colour === undefined || outline === undefined) return null
  if (!within(size, SUBTITLE_SIZE_RANGE) || !within(height, SUBTITLE_HEIGHT_RANGE)) return null
  if (!within(background, SUBTITLE_BACKGROUND_RANGE)) return null
  return { preset, size, colour, height, outline, background }
}

/** The Small / Large a device kept before the looks, as a look; the middle one was nobody's choice. */
export function legacySubtitleLook(size: unknown): SubtitleLook | null {
  if (size === 'small') return { ...DEFAULT_SUBTITLE_LOOK, size: 80 }
  if (size === 'large') return { ...DEFAULT_SUBTITLE_LOOK, size: 135 }
  return null
}

/** What the phone's own captions take of a look: its size (18 at 100 %). Android only. */
export function playerSubtitleStyle(
  platform: string,
  sizePercent: number,
): { readonly fontSize: number } | undefined {
  return platform === 'android' ? { fontSize: Math.round((18 * sizePercent) / 100) } : undefined
}
