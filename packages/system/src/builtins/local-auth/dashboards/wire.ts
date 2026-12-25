/** Build the dashboards of `local-auth` over its records, its grants and its users (planning#765). */
import {
  type AddonApi,
  type AddonContext,
  armRemovalReconcile,
  EventCategory,
  type IDeviceRemovalHookProvider,
  type IEventBus,
  type IScopedLogger,
  offeredFieldsOf,
  type RecordsAccess,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'
import type { UserManager, UserRecord } from '../../../auth/user-manager.js'
import { readConditionSite } from '../../core-blocks/step-condition-door.js'
import type { SharingStore } from '../sharing-store.js'
import { noteDashboardEvent } from './dashboard-event-audience.js'
import { DashboardRows } from './dashboard-rows.js'
import { DashboardsService, type LiveUserIds } from './dashboards-service.js'
import { getPersonDeviceReach } from './device-reach.js'
import type { ConditionReads } from './judge-conditions.js'
import { OfferedCache } from './offered-cache.js'
import { dashboardRecordKinds } from './record-kinds.js'

export interface DashboardsWiring {
  readonly records: RecordsAccess
  readonly sharing: SharingStore
  /** Resolved per call: the user manager is built after the grants. */
  readonly users: () => Pick<UserManager, 'findById'> | null
  readonly eventBus: Pick<IEventBus, 'emit'>
  /** Resolved per call: what visibility conditions are read through. */
  readonly api: () => AddonApi | undefined
  readonly logger: IScopedLogger
}

function conditionReadsOver(
  api: AddonApi | undefined,
  cache: OfferedCache,
  logger: IScopedLogger,
): ConditionReads | null {
  if (api === undefined) return null
  return {
    slice: (deviceId, capName) =>
      api.deviceState.getCapSlice.query({ deviceId, capName, confirmed: true }),
    offered: (asked) =>
      cache.get(asked, async (deviceId) =>
        offeredFieldsOf(await api.deviceManager.getWireableFields.query({ deviceId })),
      ),
    site: () => readConditionSite(api, 'dashboards', logger),
  }
}

export async function createDashboards(wiring: DashboardsWiring): Promise<DashboardsService> {
  const { records, sharing, users, eventBus, api, logger } = wiring
  await records.declare(dashboardRecordKinds)
  const offeredCache = new OfferedCache()
  const userOf = async (userId: string): Promise<UserRecord | null> => {
    const manager = users()
    if (manager === null) throw new Error('local-auth: user manager not initialized')
    return manager.findById(userId)
  }
  return new DashboardsService({
    rows: new DashboardRows(records.kind(dashboardRecordKinds.dashboards), sharing),
    shares: sharing,
    person: async (userId) => {
      const user = await userOf(userId)
      if (user === null || user.disabled === true) return null
      return { userId: user.id, isAdmin: user.isAdmin, scopes: user.scopes }
    },
    nameOf: async (userId) => {
      const user = await userOf(userId)
      return user && { username: user.username, displayName: user.displayName ?? null }
    },
    reachOf: getPersonDeviceReach,
    conditionReads: () => conditionReadsOver(api(), offeredCache, logger),
    changed: ({ id, revision, people }) => {
      const eventId = randomUUID()
      // Noted BEFORE it is sent: the hub asks who it is for as it hands it on.
      noteDashboardEvent(eventId, people)
      eventBus.emit({
        id: eventId,
        timestamp: new Date(),
        source: { type: 'addon', id: 'local-auth' },
        category: EventCategory.DashboardsChanged,
        data: { id, revision },
      })
    },
    logger,
  })
}

/** Boot housekeeping: what a half-failed delete left, then the index. Never fails auth boot. */
export async function startDashboards(
  dashboards: DashboardsService,
  liveUserIds: LiveUserIds,
  logger: IScopedLogger,
): Promise<void> {
  try {
    const swept = await dashboards.sweepOrphans(liveUserIds)
    if (swept.dashboards > 0 || swept.grants > 0) {
      logger.warn('cleaned up orphan dashboards on boot', { meta: { ...swept } })
    }
  } catch (error: unknown) {
    logger.warn('dashboard orphan sweep failed', {
      meta: { error: error instanceof Error ? error.message : String(error) },
    })
  }
  await dashboards.load()
}

/**
 * Catch up on the device deletions missed while this addon was down (D865), tombstones only.
 * `local-auth` starts before device-manager, so at boot the first pass reads nothing: it is armed
 * again once every system addon is up, and from then on it repeats on its own.
 */
export function armDashboardRemoval(
  hook: IDeviceRemovalHookProvider,
  ctx: Pick<AddonContext, 'api' | 'logger' | 'eventBus'>,
): () => void {
  const arm = (): (() => void) =>
    armRemovalReconcile({
      api: ctx.api,
      logger: ctx.logger,
      remove: (input) => hook.onDeviceRemoved(input),
    })
  let disarm = arm()
  const unsubscribe = ctx.eventBus.subscribe({ category: EventCategory.SystemAddonsReady }, () => {
    disarm()
    disarm = arm()
  })
  return () => {
    unsubscribe()
    disarm()
  }
}
