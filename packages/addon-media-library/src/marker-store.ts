import type { IScopedLogger, MediaMarkers } from '@dominevo/types'
import { parseRows, type LibraryDb } from './db.js'
import { MARKERS, MarkerRowSchema, type MarkerRow } from './rows.js'
import { NO_MARKERS } from './markers.js'

/** What identifies the bytes of one catalogued file: a changed file is a different fingerprint. */
export function fileFingerprintOf(file: {
  readonly sizeBytes: number
  readonly mtimeMs: number
}): string {
  return `${file.sizeBytes}-${file.mtimeMs}`
}

/** The stored markers of episodes, keyed by item id. */
export class MarkerStore {
  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
  ) {}

  async rowsOf(itemIds: readonly string[]): Promise<MarkerRow[]> {
    if (itemIds.length === 0) return []
    const rows = await this.db.query(MARKERS, { whereIn: { itemId: [...itemIds] } })
    return parseRows(MarkerRowSchema, rows, (message) => {
      this.logger.warn(`dropped an unreadable ${MARKERS} row: ${message}`)
    })
  }

  async write(rows: readonly MarkerRow[]): Promise<void> {
    if (rows.length === 0) return
    await this.db.upsertMany(MARKERS, ['itemId'], rows)
  }

  /**
   * The markers of `itemId` for the file it has NOW. A row computed from another file is stale and serves
   * nothing: a marker is never carried over to bytes it was not measured on.
   */
  async markersOf(itemId: string, fileFingerprint: string | null): Promise<MediaMarkers> {
    if (fileFingerprint === null) return NO_MARKERS
    const [row] = await this.rowsOf([itemId])
    if (row === undefined || row.fileFingerprint !== fileFingerprint) return NO_MARKERS
    return markersOfRow(row)
  }
}

export function markersOfRow(row: MarkerRow): MediaMarkers {
  return {
    intro:
      row.introStartSec === null || row.introEndSec === null
        ? null
        : { startSec: row.introStartSec, endSec: row.introEndSec },
    credits: row.creditsStartSec === null ? null : { startSec: row.creditsStartSec },
  }
}
