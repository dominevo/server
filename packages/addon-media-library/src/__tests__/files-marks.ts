/** What a person left on a title, and a picture of all of it to compare before and after. */
import { CHOSEN_MATCHES, ITEMS, PROGRESS, WATCHLIST } from '../rows.js'
import type { FilesRig } from './files-rig.js'

export async function leaveMarks(rig: FilesRig): Promise<void> {
  const series = await rig.item('series')
  const movie = await rig.item('movie')
  const first = await rig.item('episode', 1)
  const { db } = rig.real
  await db.upsertMany(
    PROGRESS,
    ['userId', 'itemId'],
    [first, movie].map((row) => ({
      userId: 'admin',
      itemId: row.id,
      positionMs: 1_000,
      durationMs: 60_000,
      updatedAt: 1,
      watched: false,
    })),
  )
  await db.upsertMany(
    WATCHLIST,
    ['userId', 'itemId'],
    [series, movie].map((row) => ({ userId: 'admin', itemId: row.id, addedAt: 1 })),
  )
  await db.upsertMany(
    CHOSEN_MATCHES,
    ['itemId'],
    [series, movie].map((row, index) => ({
      itemId: row.id,
      kind: row.kind,
      tmdbId: index + 7,
      chosenBy: 'admin',
      chosenAt: 1,
    })),
  )
}

const sorted = (rows: readonly Readonly<Record<string, unknown>>[], ...by: string[]) =>
  rows.toSorted((a, b) =>
    by
      .map((key) => String(a[key]))
      .join()
      .localeCompare(by.map((key) => String(b[key])).join()),
  )

/** Everything but where the files are and when the last scan looked. */
export async function everything(rig: FilesRig): Promise<unknown> {
  const { db } = rig.real
  const items = await db.query(ITEMS, {})
  const chosen = await db.query(CHOSEN_MATCHES, {})
  return {
    items: sorted(items, 'id').map(
      ({ id, kind, parentId, title, year, seasonNumber, episodeNumber, tmdbId, addedAt }) => ({
        id,
        kind,
        parentId,
        title,
        year,
        seasonNumber,
        episodeNumber,
        tmdbId,
        addedAt,
      }),
    ),
    progress: sorted(await db.query(PROGRESS, {}), 'userId', 'itemId'),
    watchlist: sorted(await db.query(WATCHLIST, {}), 'userId', 'itemId'),
    chosen: sorted(chosen, 'itemId').map(({ itemId, tmdbId }) => ({ itemId, tmdbId })),
  }
}

export async function pathsOf(rig: FilesRig): Promise<readonly string[]> {
  const items = await rig.real.db.query(ITEMS, {})
  return items
    .flatMap((row) => (typeof row['filePath'] === 'string' ? [row['filePath']] : []))
    .toSorted()
}
