/**
 * The tRPC-shaped `SettingsStoreClient` over a real backend, THROUGH the settings-store door: what
 * the stores of this addon send is checked as it is on a hub (D1267).
 */
import type { SettingsStoreClient } from '@dominevo/types'
import { doorOver } from '../../../../../system/src/builtins/sqlite-storage/__tests__/support/door-over-backend.js'
import type { DataTarget } from '../../../../../system/src/builtins/sqlite-storage/file-host-handlers.js'

export function clientThroughDoor(backend: DataTarget): SettingsStoreClient {
  const door = doorOver(backend)
  return {
    declareCollection: { mutate: (i) => door.declareCollection(i) },
    get: { query: (i) => door.get(i) },
    set: { mutate: (i) => door.set(i) },
    query: { query: (i) => door.query(i) },
    insert: { mutate: (i) => door.insert(i) },
    insertMany: { mutate: (i) => door.insertMany(i) },
    upsert: { mutate: (i) => door.upsert(i) },
    upsertMany: { mutate: (i) => door.upsertMany(i) },
    update: { mutate: (i) => door.update(i) },
    updateWhere: { mutate: (i) => door.updateWhere(i) },
    delete: { mutate: (i) => door.delete(i) },
    deleteWhere: { mutate: (i) => door.deleteWhere(i) },
    transact: { mutate: (i) => door.transact(i) },
    count: { query: (i) => door.count(i) },
    aggregate: { query: (i) => door.aggregate(i) },
    histogram: { query: (i) => door.histogram(i) },
    isEmpty: { query: (i) => door.isEmpty(i) },
  }
}
