import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqliteSettingsBackend } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { doorOver } from '../../../system/src/builtins/sqlite-storage/__tests__/support/door-over-backend.js'
import type { AuditEvent, AuditWriter } from '../audit-ledger.js'
import { createLibraryDb, transactOp, withOptionalId } from '../db-adapter.js'
import type { LibraryDb } from '../db.js'

export interface LoggedLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly tags: Readonly<Record<string, string | number>>
  readonly meta?: Readonly<Record<string, unknown>>
}

export type RecordingLogger = IScopedLogger & {
  readonly lines: LoggedLine[]
}

export function recordingLogger(): RecordingLogger {
  const lines: LoggedLine[] = []
  const write =
    (level: LoggedLine['level']) =>
    (
      message: string,
      extras?: {
        readonly tags?: Readonly<Record<string, string | number>>
        readonly meta?: Readonly<Record<string, unknown>>
      },
    ): void => {
      lines.push({
        level,
        message,
        tags: extras?.tags ?? {},
        ...(extras?.meta === undefined ? {} : { meta: extras.meta }),
      })
    }
  const logger: RecordingLogger = {
    lines,
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export interface RealDb {
  readonly db: LibraryDb
  readonly backend: SqliteSettingsBackend
  readonly dir: string
  close(): void
}

/** The real SQLite settings backend behind the {@link LibraryDb} adapter, reached through the hub's own door (D1267). */
export async function openRealDb(): Promise<RealDb> {
  const dir = mkdtempSync(join(tmpdir(), 'dominevo-media-library-'))
  const backend = new SqliteSettingsBackend(join(dir, 'dominevo.db'))
  await backend.initialize()
  const door = doorOver(backend)
  const db = createLibraryDb({
    declareCollection: (declaration) => door.declareCollection(declaration),
    query: (collection, filter, columns) =>
      door.query({
        collection,
        ...(filter ? { filter } : {}),
        ...(columns ? { columns } : {}),
      }),
    count: (collection, filter) => door.count({ collection, ...(filter ? { filter } : {}) }),
    upsertMany: async (collection, conflict, records) => {
      await door.upsertMany({
        collection,
        conflict,
        records: records.map(withOptionalId),
      })
    },
    deleteWhere: async (collection, filter) =>
      (await door.deleteWhere({ collection, filter })).deleted,
    transact: async (writes) => {
      await door.transact({ ops: writes.map(transactOp) })
    },
  })
  return {
    db,
    backend,
    dir,
    close: () => {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export interface RecordingAudit extends AuditWriter {
  readonly events: AuditEvent[]
}

/** An audit writer that keeps every event it is given. */
export function recordingAudit(): RecordingAudit {
  const events: AuditEvent[] = []
  return {
    events,
    record: async (event) => {
      events.push(event)
    },
  }
}
