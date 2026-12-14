import { type z } from 'zod'
import { type AuditWriter } from './audit-ledger.js'
import { type mediaLibraryActions } from './custom-actions.js'
import type { LibraryDb } from './db.js'
import { clearFolderPin, pinMatch } from './folder-pins.js'
import { audited } from './provider.js'

type PinInput = z.infer<(typeof mediaLibraryActions)['setPinnedMatch']['input']>
type PinResult = Awaited<ReturnType<typeof pinMatch>>
type ClearInput = z.infer<(typeof mediaLibraryActions)['clearPinnedMatch']['input']>
type ClearResult = z.infer<(typeof mediaLibraryActions)['clearPinnedMatch']['output']>

export interface PinActions {
  readonly setPinnedMatch: (input: PinInput) => Promise<PinResult>
  readonly clearPinnedMatch: (input: ClearInput) => Promise<ClearResult>
}

/** The two manual folder-pin actions, each writing one audit row. A refused pin is `skipped`, not `ok`. */
export function createPinActions(db: LibraryDb, audit: AuditWriter): PinActions {
  return {
    setPinnedMatch: async (input) =>
      audited(
        audit,
        { action: 'pin-match', subject: { kind: input.kind, id: input.path } },
        () =>
          pinMatch(
            db,
            { path: input.path, kind: input.kind, tvdbId: input.tvdbId, tmdbId: input.tmdbId },
            Date.now(),
          ),
        (result) => (result.pinned ? undefined : (result.reason ?? 'not-pinned')),
      ),
    clearPinnedMatch: async (input) =>
      audited(audit, { action: 'clear-match', detail: { path: input.path } }, async () => {
        await clearFolderPin(db, 'manual', input.path)
        return { path: input.path, pinned: false }
      }),
  }
}
