/**
 * The settings-store door over ONE open backend: the real `PlacementRouter`, so a spec's calls pass
 * the same input check and the same reserved names as an addon's do on a hub (D1267). A consumer
 * whose calls the door would refuse fails in its own spec, not on a running hub.
 */
import type { DataStoreDatabase, IScopedLogger } from '@dominevo/types'
import { callData, type DataTarget } from '../../file-host-handlers.js'
import type { OwnedSqliteFile } from '../../owned-sqlite-file.js'
import { PlacementRouter } from '../../placement-router.js'

const silent: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

function notServed(): Promise<never> {
  return Promise.reject(new Error('door-over-backend: only the data calls are served'))
}

/**
 * One database id over the shared backend. All of them are one SQLite file here, so none claims a
 * table: which file a table lives in is `placement-router.heavy.spec.ts`'s to prove, not this.
 */
function fileOver(backend: DataTarget, databaseId: DataStoreDatabase): OwnedSqliteFile {
  return {
    databaseId,
    livePath: '',
    call: (op, input) => callData(backend, op, input),
    declaredCollections: () => new Set(),
    hasTable: async () => false,
    records: notServed,
    vector: notServed,
    listPhysicalTables: notServed,
    servingThreadId: notServed,
    snapshot: notServed,
    migrate: notServed,
    stop: async () => undefined,
  }
}

/** `backend` is structural: a spec may hold the class of the built package. */
export function doorOver(backend: DataTarget): PlacementRouter {
  return new PlacementRouter({
    files: [fileOver(backend, 'settings')],
    open: async (databaseId) => fileOver(backend, databaseId),
    logger: silent,
  })
}
