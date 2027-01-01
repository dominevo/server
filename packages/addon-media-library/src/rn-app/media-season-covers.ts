/**
 * media-season-covers — what the hub offers as a season's picture, and how the sheet sorts it.
 */
import type { MediaSeasonCover, MediaSeasonCovers } from '@dominevo/types'
import { languageName } from './media-tracks.js'

type Wire = Readonly<Record<string, unknown>>

function isWire(v: unknown): v is Wire {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

function parseCover(raw: unknown): MediaSeasonCover | null {
  if (!isWire(raw)) return null
  const { id, kind, previewUrl } = raw
  if (typeof id !== 'string' || typeof previewUrl !== 'string') return null
  if (kind !== 'season' && kind !== 'series' && kind !== 'file') return null
  return {
    id,
    kind,
    previewUrl,
    language: textOrNull(raw.language),
    textless: raw.textless === true,
  }
}

/** `null`: not an answer that can be read, which is never "nothing is offered". */
export function parseSeasonCovers(raw: unknown): MediaSeasonCovers | null {
  if (!isWire(raw) || !Array.isArray(raw.covers)) return null
  return {
    automaticUrl: textOrNull(raw.automaticUrl),
    chosenId: textOrNull(raw.chosenId),
    covers: raw.covers.map(parseCover).filter((c) => c !== null),
    unread: raw.unread === true,
  }
}

export const ALL_COVERS = 'all'
export const TEXTLESS_COVERS = 'textless'

export interface CoverFilter {
  readonly id: string
  /** The language's name; absent for "all" and "without text", which the app words itself. */
  readonly name: string | null
}

/** "All", "without text" when one is, and the languages on offer, the app's own first. */
export function coverFilters(
  covers: readonly MediaSeasonCover[],
  locale: string,
): readonly CoverFilter[] {
  const codes = [...new Set(covers.flatMap((c) => (c.language === null ? [] : [c.language])))]
  const own = locale.slice(0, 2)
  const rank = (code: string): number => (code === own ? 0 : code === 'en' ? 1 : 2)
  return [
    { id: ALL_COVERS, name: null },
    ...(covers.some((c) => c.textless) ? [{ id: TEXTLESS_COVERS, name: null }] : []),
    ...codes
      .toSorted((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .map((code) => ({ id: code, name: languageName(code, locale) ?? code.toUpperCase() })),
  ]
}

export function filteredCovers(
  covers: readonly MediaSeasonCover[],
  filter: string,
): readonly MediaSeasonCover[] {
  if (filter === ALL_COVERS) return covers
  return covers.filter((c) => (filter === TEXTLESS_COVERS ? c.textless : c.language === filter))
}

const COVER_COLUMNS = 3

/** The picture width that puts three framed tiles side by side in `available`. */
export function coverTileWidth(available: number, gap: number, frame: number): number {
  return Math.floor((available - gap * (COVER_COLUMNS - 1)) / COVER_COLUMNS) - frame * 2
}
