/**
 * The `dashboards` record kind (planning#765), owned by `local-auth` because it owns the users a
 * dashboard belongs to and the grants it is shared through.
 *
 * Declared on its OWN, never folded into `localAuthRecordKinds` (the phase-6 adoption set), the
 * same way `sharing-grants` is. `content` is stored as parsed: the schema keeps the keys a newer
 * page wrote and this version does not know.
 */
import {
  DASHBOARD_BOUNDS,
  DashboardContentSchema,
  type DashboardContent,
  type DefinedRecordKind,
  defineRecordKinds,
} from '@dominevo/types'
import { z } from 'zod'
import type { IsolatedRecordKinds } from '../../records-isolated.js'

/** One dashboard. The record id is the dashboard id. */
export type DashboardBody = {
  readonly id: string
  readonly ownerUserId: string
  readonly revision: number
  readonly updatedAt: number
  readonly updatedBy: string
  readonly content: DashboardContent
}
export const DashboardBodySchema: z.ZodType<DashboardBody> = z.object({
  id: z.string().min(1),
  ownerUserId: z.string().min(1),
  revision: z.number().int().positive(),
  updatedAt: z.number().int(),
  updatedBy: z.string().min(1),
  content: DashboardContentSchema,
})

/** The document bound plus room for the row's own fields. */
const ROW_MAX_DATA_BYTES: number = DASHBOARD_BOUNDS.bytes + 4 * 1024

const _dashboardRecordKinds = defineRecordKinds({
  dashboards: {
    schema: DashboardBodySchema,
    class: 'config',
    writeTrigger:
      'a person creates, saves or duplicates a dashboard (dashboards.create / update / duplicate), or a removed device is taken out of one',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'owner', fields: ['ownerUserId'] }],
    retention: {
      none: 'a dashboard goes when its owner or an admin deletes it, or with its owner (deleteUser)',
    },
    maxDataBytes: ROW_MAX_DATA_BYTES,
  },
}) satisfies IsolatedRecordKinds

export type DashboardRecordKindsMap = {
  readonly dashboards: DefinedRecordKind<z.ZodType<DashboardBody>>
}

export const dashboardRecordKinds: DashboardRecordKindsMap = _dashboardRecordKinds
