/**
 * The hub-store migration catalogue (D987): every migration the hub applies to
 * `dominevo.db`, `events.db` and `history.db` at boot, in declaration order.
 *
 * The engine is proven on test migrations; a real conversion arrives with the shape change that
 * needs it, as one entry here with a spec that asserts a marked field survived. The catalogue is
 * empty today: the conversions of earlier releases were removed (planning#916) because a fresh
 * install builds their end state directly. The ids they used are listed in
 * `retired-hub-migrations.ts` and are never reused.
 */
import type { HubMigration } from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const HUB_MIGRATIONS: readonly HubMigration[] = []
