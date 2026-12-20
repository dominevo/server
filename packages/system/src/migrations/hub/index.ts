/**
 * The hub-store migration catalogue (D987): every migration the hub applies to
 * `dominevo.db`, `events.db` and `history.db` at boot, in declaration order.
 *
 * The engine is proven on test migrations; a real conversion arrives with the shape change that
 * needs it, as one entry here with a spec that asserts a marked field survived. The catalogue holds
 * one conversion today (the person grant items, D1130); the rest were removed: the conversions of earlier releases were removed (planning#916) because a fresh
 * install builds their end state directly. The ids they used are listed in
 * `retired-hub-migrations.ts` and are never reused.
 */
import type { HubMigration } from '../../builtins/sqlite-storage/migrations/migration-types.js'
import { BREAK_GLASS_ADMIN_MIGRATION } from './2026-12-05-break-glass-admin.js'
import { FEATURE_GRANTS_MIGRATION } from './2026-12-05-feature-grants.js'
import { NOTIFICATION_TARGET_OWNER_MIGRATION } from './2026-12-05-notification-target-owner.js'
import { PERSON_ACCESS_GRANTS_MIGRATION } from './2026-12-04-person-access-grants.js'
import { RECURSIVE_AREAS_MIGRATION } from './2026-12-06-recursive-areas.js'
import { WIDGET_DESIGN_V2_MIGRATION } from './2026-12-20-widget-design-v2.js'
import { RETIRE_ALLOWED_DEVICES_MIGRATION } from './2026-12-09-retire-allowed-devices.js'

export const HUB_MIGRATIONS: readonly HubMigration[] = [
  PERSON_ACCESS_GRANTS_MIGRATION,
  FEATURE_GRANTS_MIGRATION,
  BREAK_GLASS_ADMIN_MIGRATION,
  NOTIFICATION_TARGET_OWNER_MIGRATION,
  RECURSIVE_AREAS_MIGRATION,
  RETIRE_ALLOWED_DEVICES_MIGRATION,
  WIDGET_DESIGN_V2_MIGRATION,
]
