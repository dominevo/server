import { keepStoredMatch } from './chosen-items.js'
import { type ChoiceDeps, settleChoices } from './chosen-source.js'
import { type DbData, parseRows, queryAllIn } from './db.js'
import { ITEMS, ItemRowSchema, type SourceSays } from './rows.js'

/**
 * Stores the scan's items. A row whose match changed after `mark`, or whose chosen title was not read,
 * keeps the match stored for it.
 */
export async function writeItems(
  choices: ChoiceDeps,
  said: ReadonlyMap<string, SourceSays>,
  mark: number,
  missed: ReadonlySet<string>,
  writes: readonly DbData[],
): Promise<void> {
  if (writes.length === 0) return
  const { db, gate } = choices
  await gate.exclusive(async () => {
    // A choice made while this scan was reading is held against what the scan read.
    await settleChoices(choices, said)
    const idOf = (write: DbData, key: 'id' | 'parentId'): string => String(write[key] ?? '')
    const changed = (write: DbData): boolean =>
      gate.writtenSince(idOf(write, 'id'), mark) || gate.writtenSince(idOf(write, 'parentId'), mark)
    const kept = writes.filter((write) => changed(write) || missed.has(idOf(write, 'id')))
    const stored = new Map(
      parseRows(
        ItemRowSchema,
        await queryAllIn(
          db,
          ITEMS,
          'id',
          'id',
          kept.map((write) => idOf(write, 'id')),
        ),
        () => undefined,
      ).map((row) => [row.id, row]),
    )
    await db.upsertMany(
      ITEMS,
      ['id'],
      writes.map((write) => {
        const held = stored.get(idOf(write, 'id'))
        if (held !== undefined) return keepStoredMatch(write, held)
        // An episode first seen by a scan that began before the choice: nothing it was told applies.
        return changed(write)
          ? { ...write, overview: null, details: null, translations: null, posterSource: null }
          : write
      }),
    )
  })
}
