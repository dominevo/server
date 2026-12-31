/** A dashboards service over the REAL records engine and the REAL sharing store. */
import {
  type CapCaller,
  createRecordsAccess,
  type DashboardContent,
  DashboardContentSchema,
  type DashboardWidget,
  type IScopedLogger,
  offeredFieldsOf,
  type RecordsAccess,
} from '@dominevo/types'
import { vi } from 'vitest'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { sharingRecordKinds } from '../../sharing-record-kinds.js'
import { SharingStore } from '../../sharing-store.js'
import { DashboardRows, type DashboardShares } from '../dashboard-rows.js'
import {
  type DashboardChange,
  type DashboardsDeps,
  DashboardsService,
} from '../dashboards-service.js'
import type { ConditionReads } from '../judge-conditions.js'
import type { PersonDeviceReach, PersonDeviceReachOf } from '../device-reach.js'
import { dashboardRecordKinds } from '../record-kinds.js'

export const ALICE: CapCaller = { userId: 'alice', isAdmin: false }
export const BOB: CapCaller = { userId: 'bob', isAdmin: false }
export const CAROL: CapCaller = { userId: 'carol', isAdmin: false }
export const ROOT: CapCaller = { userId: 'root', isAdmin: true }

/** Which devices a person holds each right on. */
export interface Rights {
  readonly sees?: readonly number[]
  /** Devices the hub does not know yet. */
  readonly unknown?: readonly number[]
  readonly command?: readonly number[]
  readonly watch?: readonly number[]
  readonly chart?: readonly number[]
}

export type CoreWidget = 'device-tile' | 'camera' | 'sensor-chart' | 'scene-button'

export interface WidgetSpec {
  readonly id: string
  readonly widgetId?: string
  readonly devices: readonly number[]
  readonly visible?: DashboardWidget['visible']
  readonly config?: DashboardWidget['config']
  readonly look?: DashboardWidget['look']
  readonly second?: DashboardWidget['second']
}

/** One page, one section, every widget placed on phone and desktop, and in an unknown breakpoint. */
export function doc(title: string, widgets: readonly WidgetSpec[]): DashboardContent {
  const items = widgets.map((w, i) => ({ id: w.id, x: 0, y: i, w: 1, h: 1 }))
  const layout = { sections: [{ id: 'section01', x: 0, y: 0, w: 4, widgets: items }] }
  return DashboardContentSchema.parse({
    title,
    futureKey: { kept: true },
    pages: [
      {
        id: 'page0001',
        title: 'Home',
        sections: [
          {
            id: 'section01',
            title: 'Room',
            widgets: widgets.map((w) => ({
              id: w.id,
              source: 'core',
              widgetId: w.widgetId ?? 'device-tile',
              devices: [...w.devices],
              config: w.config ?? {},
              futureKey: w.id,
              ...(w.visible === undefined ? {} : { visible: w.visible }),
              ...(w.look === undefined ? {} : { look: w.look }),
              ...(w.second === undefined ? {} : { second: w.second }),
            })),
          },
        ],
        layouts: { phone: layout, desktop: layout, wall: layout },
      },
    ],
  })
}

export const tile = (id: string, ...devices: number[]): WidgetSpec => ({ id, devices })
export const camera = (id: string, ...devices: number[]): WidgetSpec => ({
  id,
  widgetId: 'camera',
  devices,
})
export const chart = (id: string, ...devices: number[]): WidgetSpec => ({
  id,
  widgetId: 'sensor-chart',
  devices,
})

export function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export interface World {
  readonly service: DashboardsService
  readonly sharing: SharingStore
  readonly records: RecordsAccess
  /** What every service of this world reads and writes, to spy on. */
  readonly rows: DashboardRows
  readonly changed: ReturnType<typeof vi.fn<(change: DashboardChange) => void>>
  /** Share through the service, the way the addon does. */
  readonly share: (id: string, userId: string, level: 'view' | 'edit') => Promise<void>
  /** Another service over the same rows: a restart. */
  readonly restart: (overrides?: Partial<DashboardsDeps>) => DashboardsService
}

export interface WorldOptions {
  readonly rights?: Readonly<Record<string, Rights>>
  /** Users with no live row. */
  readonly gone?: readonly string[]
  /** What people call themselves; nobody has a name unless a spec gives it. */
  readonly names?: Readonly<Record<string, string>>
  readonly shares?: (real: SharingStore) => DashboardShares
  readonly reachOf?: () => PersonDeviceReachOf | null
  /** What visibility conditions read; `null` = the hub cannot read yet. */
  readonly conditionReads?: ConditionReads | null
}

/** Every device offers the same few readings, and none has a value. */
const USUAL_READS: ConditionReads = {
  slice: async () => null,
  offered: async () =>
    offeredFieldsOf({
      caps: [
        { cap: 'lock-control', fields: [{ path: 'state' }] },
        { cap: 'power-meter', fields: [{ path: 'power' }] },
      ],
    }),
  site: async () => ({ timeZone: 'UTC', lat: 0, lon: 0 }),
}

export async function world(options: WorldOptions = {}): Promise<World> {
  const w = makeRecordsWorld()
  await w.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: w.transportFor('local-auth'),
    secrets: null,
  })
  await records.declare(sharingRecordKinds)
  await records.declare(dashboardRecordKinds)
  const rights = options.rights ?? {}
  const reach = (userId: string, isAdmin: boolean): PersonDeviceReach => {
    const mine = rights[userId] ?? {}
    const has = (list: readonly number[] | undefined) => (id: number) =>
      isAdmin || (list ?? []).includes(id)
    return {
      sight: (id) =>
        mine.unknown?.includes(id) === true ? 'unknown' : has(mine.sees)(id) ? 'seen' : 'hidden',
      mayCommand: has(mine.command),
      mayWatch: has(mine.watch),
      mayChart: has(mine.chart),
    }
  }
  const sharing: SharingStore = new SharingStore(
    records.kind(sharingRecordKinds['sharing-grants']),
    { owners: { dashboard: (id) => service.ownerOf(id) } },
  )
  const changed = vi.fn<(change: DashboardChange) => void>()
  const shares = options.shares?.(sharing) ?? sharing
  const rows = new DashboardRows(records.kind(dashboardRecordKinds.dashboards), shares)
  let clock = 1_000
  const build = (overrides: Partial<DashboardsDeps> = {}): DashboardsService =>
    new DashboardsService({
      rows,
      shares,
      person: async (userId) =>
        options.gone?.includes(userId) === true
          ? null
          : { userId, isAdmin: userId === 'root', scopes: [] },
      nameOf: async (userId) =>
        options.gone?.includes(userId) === true
          ? null
          : { username: `${userId}@login`, displayName: options.names?.[userId] ?? null },
      reachOf: options.reachOf ?? (() => (person) => reach(person.userId, person.isAdmin)),
      conditionReads: () =>
        options.conditionReads === undefined ? USUAL_READS : options.conditionReads,
      changed,
      logger: silentLogger(),
      now: () => ++clock,
      ...overrides,
    })
  const service = build()
  await service.load()
  return {
    service,
    sharing,
    records,
    rows,
    changed,
    share: async (id, userId, level) => {
      await service.grantWrite(id, () =>
        sharing.grant(ROOT, { resource: { kind: 'dashboard', id }, userId, level }),
      )
    },
    restart: build,
  }
}

/** Create and return the id, or fail the spec with the refusal. */
export async function make(
  w: World,
  caller: CapCaller,
  content: DashboardContent,
): Promise<string> {
  const saved = await w.service.create({ caller, content })
  if (saved.status !== 'saved') throw new Error(`not saved: ${JSON.stringify(saved)}`)
  return saved.dashboard.id
}
