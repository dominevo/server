/**
 * Whether the library already had a file of this film, or of this season and episode, before a scan:
 * then a new file of it is a better copy, or a second one, and nothing new to watch. Any source
 * counts. Built once per scan from the rows the scan read anyway.
 *
 * Two titles are the same by TMDB id; by name and year only when one of the two has no id.
 */
import { foldTitle } from './naming.js'
import type { ItemRow } from './rows.js'

type Named = Pick<ItemRow, 'title' | 'year' | 'tmdbId'>
type Part = Named & Pick<ItemRow, 'kind' | 'parentId' | 'seasonNumber' | 'episodeNumber'>

export interface HeldParts {
  readonly byParent: ReadonlySet<string>
  readonly byTmdb: ReadonlySet<string>
  /** Name key → the TMDB id of each title held under it. */
  readonly byName: ReadonlyMap<string, readonly (number | null)[]>
}

/** `null`: not a film, nor an episode with its numbers. */
function partOf({ kind, seasonNumber, episodeNumber }: Part): string | null {
  if (kind === 'movie') return 'movie'
  return kind !== 'episode' || seasonNumber === null || episodeNumber === null
    ? null
    : `${String(seasonNumber)}x${String(episodeNumber)}`
}

const parentKey = (part: string, parentId: string): string => `${part}\n${parentId}`
const tmdbKey = (part: string, tmdbId: number): string => `${part}\n${String(tmdbId)}`
const nameKey = (part: string, { title, year }: Named): string =>
  `${part}\n${foldTitle(title)}\n${String(year)}`

/** `counts`: whether a row's file is still in a connected source. */
export function heldPartsOf(
  library: Iterable<ItemRow>,
  counts: (row: ItemRow) => boolean,
): HeldParts {
  const rows = [...library]
  const byId = new Map(rows.map((row) => [row.id, row]))
  const byParent = new Set<string>()
  const byTmdb = new Set<string>()
  const byName = new Map<string, (number | null)[]>()
  for (const row of rows) {
    const part = partOf(row)
    if (part === null || row.filePath === null || !counts(row)) continue
    if (row.kind === 'episode' && row.parentId !== null) byParent.add(parentKey(part, row.parentId))
    const title = row.kind === 'movie' ? row : byId.get(row.parentId ?? '')
    if (title === undefined) continue
    if (title.tmdbId !== null) byTmdb.add(tmdbKey(part, title.tmdbId))
    const name = nameKey(part, title)
    const ids = byName.get(name)
    if (ids === undefined) byName.set(name, [title.tmdbId])
    else ids.push(title.tmdbId)
  }
  return { byParent, byTmdb, byName }
}

/** `series`: the series of an episode, as the scan has it now. */
export function heldBefore(held: HeldParts, item: Part, series: Named | undefined): boolean {
  const part = partOf(item)
  if (part === null) return false
  if (item.kind === 'episode' && item.parentId !== null) {
    if (held.byParent.has(parentKey(part, item.parentId))) return true
  }
  const title = item.kind === 'movie' ? item : series
  if (title === undefined) return false
  if (title.tmdbId !== null && held.byTmdb.has(tmdbKey(part, title.tmdbId))) return true
  const sameName = held.byName.get(nameKey(part, title)) ?? []
  return title.tmdbId === null ? sameName.length > 0 : sameName.includes(null)
}
