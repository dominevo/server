import type { IScopedLogger } from '@dominevo/types'
import { type z } from 'zod'
import { type AuditWriter } from './audit-ledger.js'
import { type ChoiceDeps, removeChoice } from './chosen-source.js'
import { loadChosen } from './chosen-store.js'
import { type mediaLibraryActions } from './custom-actions.js'
import { type LibraryDb, parseRows, queryAllIn } from './db.js'
import { FOLDER } from './folder-items.js'
import {
  clearFolderPin,
  type FolderPinIndex,
  loadFolderPins,
  pinEntryForPath,
  pinMatch,
} from './folder-pins.js'
import type { MatchGate } from './match-gate.js'
import { audited } from './provider.js'
import { ITEMS, ItemRowSchema, type ChosenMatchRow, type ItemRow } from './rows.js'
import { seriesDirOf } from './sidecars.js'

type PinInput = z.infer<(typeof mediaLibraryActions)['setPinnedMatch']['input']>
type PinResult = z.infer<(typeof mediaLibraryActions)['setPinnedMatch']['output']>
type ClearInput = z.infer<(typeof mediaLibraryActions)['clearPinnedMatch']['input']>
type ClearResult = z.infer<(typeof mediaLibraryActions)['clearPinnedMatch']['output']>

export interface PinActions {
  readonly setPinnedMatch: (input: PinInput) => Promise<PinResult>
  readonly clearPinnedMatch: (input: ClearInput) => Promise<ClearResult>
}

export interface PinActionDeps {
  readonly db: LibraryDb
  readonly audit: AuditWriter
  readonly gate: MatchGate
  readonly logger: IScopedLogger
}

/** The chosen titles among what the manual pin just written at `path` settles. */
async function coveredChoices(
  { db, logger }: PinActionDeps,
  path: string,
  kind: 'series' | 'movie',
): Promise<readonly { readonly choice: ChosenMatchRow; readonly item: ItemRow }[]> {
  const warn = (message: string): void => logger.warn(`dropped an unreadable row: ${message}`)
  const chosen = await loadChosen(db, warn)
  const read = async (field: 'id' | 'parentId'): Promise<ItemRow[]> =>
    parseRows(ItemRowSchema, await queryAllIn(db, ITEMS, 'id', field, [...chosen.keys()]), warn)
  const items = (await read('id')).filter((row) => row.sourceId === FOLDER && row.kind === kind)
  if (items.length === 0) return []
  const episodes = kind === 'series' ? await read('parentId') : []
  const pins: FolderPinIndex = await loadFolderPins(db, warn)
  const written = pins.byPath.get(path.replace(/\/+$/, ''))
  const settles = (target: string): boolean =>
    written !== undefined && pinEntryForPath(pins, target, kind) === written
  return items.flatMap((item) => {
    const choice = chosen.get(item.id)
    const targets =
      kind === 'movie'
        ? [item.filePath]
        : episodes
            .filter((episode) => episode.parentId === item.id)
            .map((episode) => (episode.filePath === null ? null : seriesDirOf(episode.filePath)))
    const covered = targets.some((target) => target !== null && settles(target))
    return choice !== undefined && covered ? [{ choice, item }] : []
  })
}

/**
 * The later act of an administrator wins: a title chosen before for what this pin settles is taken
 * away, or the pin would be stored and never applied. Answers how many.
 */
async function replaceChoices(deps: PinActionDeps, input: PinInput): Promise<number> {
  const { db, gate, logger, audit } = deps
  if (input.tvdbId === null && input.tmdbId === null) return 0
  const ticket = gate.ticket()
  const choices: ChoiceDeps = { db, gate, logger, now: () => Date.now() }
  const replaced = await gate.exclusive(async () => {
    const covered = await coveredChoices(deps, input.path, input.kind)
    for (const { item } of covered) await removeChoice(choices, item.id, ticket)
    return covered
  })
  for (const { choice, item } of replaced) {
    await audit.record({
      action: 'set-match',
      subject: { kind: choice.kind, id: item.id, label: item.title },
      outcome: 'ok',
      detail: { oldTmdbId: choice.tmdbId, tmdbId: 'automatic', replacedBy: 'pin-match' },
    })
  }
  return replaced.length
}

/** The two manual folder-pin actions, each writing one audit row. A refused pin is `skipped`, not `ok`. */
export function createPinActions(deps: PinActionDeps): PinActions {
  const { db, audit } = deps
  return {
    setPinnedMatch: async (input) =>
      audited(
        audit,
        { action: 'pin-match', subject: { kind: input.kind, id: input.path } },
        async () => {
          const result = await pinMatch(
            db,
            { path: input.path, kind: input.kind, tvdbId: input.tvdbId, tmdbId: input.tmdbId },
            Date.now(),
          )
          return { ...result, replaced: result.pinned ? await replaceChoices(deps, input) : 0 }
        },
        (result) => (result.pinned ? undefined : (result.reason ?? 'not-pinned')),
      ),
    clearPinnedMatch: async (input) =>
      audited(audit, { action: 'clear-match', detail: { path: input.path } }, async () => {
        await clearFolderPin(db, 'manual', input.path)
        return { path: input.path, pinned: false }
      }),
  }
}
