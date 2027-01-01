/** What an item was found as, kept with a file that is no longer where that says. */
import { basename } from 'node:path'
import type { ItemRow } from '../rows.js'
import type { OriginRow } from './origins.js'

const namedAs = (row: ItemRow): { title: string; year: number | null } => ({
  title: row.sourceSays?.title ?? row.title,
  year: row.sourceSays === null || row.sourceSays === undefined ? row.year : row.sourceSays.year,
})

/** The record of the file of `row` once it is at `path`; `series` is the series of an episode. */
export function originOf(
  row: ItemRow,
  series: ItemRow,
  path: string,
  replaces: string | null,
): OriginRow {
  if (row.kind !== 'episode') {
    return {
      path,
      kind: 'movie',
      itemId: row.id,
      seriesId: null,
      ...namedAs(row),
      season: null,
      episode: null,
      replaces,
    }
  }
  return {
    path,
    kind: 'episode',
    itemId: row.id,
    seriesId: series.id,
    ...namedAs(series),
    season: row.seasonNumber,
    episode: row.episodeNumber,
    replaces,
  }
}

/** A title the manager of another library keeps: it names the paths, so a move here would be undone. */
export const isManagedElsewhere = (rows: readonly ItemRow[]): boolean =>
  rows.some((row) => row.filePath !== null && row.sourceId !== 'folder')

export const nameOf = (path: string): string => basename(path)
