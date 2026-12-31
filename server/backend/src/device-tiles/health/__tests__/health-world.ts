/** A small house behind the real `device-tiles` provider, for the specs of the system widgets. */
import {
  type CapCaller,
  englishLookup,
  type IDeviceTilesProvider,
  type IScopedLogger,
  type NcStandingState,
  type NodeDirectory,
  type RecordingFleetState,
  type StorageLocation,
  type UserScope,
} from '@dominevo/types'
import type { DeviceManagerPort, SectionDevice } from '../../../camera-controls/linked-set.js'
import { NO_HEALTH_PORTS } from '../../__tests__/no-health-ports.js'
import { createDeviceTilesProvider } from '../../device-tiles-provider.js'
import { createGridPresets } from '../../grid-presets.js'
import type { SharedReadClock } from '../../shared-read.js'
import { createWidgetLibrary } from '../../widget-library.js'
import type { HealthPorts } from '../health-reads.js'
import { heldRead } from '../held-read.js'

export const NOW = 1_800_000_000_000
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

type Slices = Readonly<Record<string, Readonly<Record<string, unknown>> | null>>
export interface TestDevice extends Partial<SectionDevice> {
  readonly id: number
  readonly slices?: Slices
}

export const online = { online: true, lastChangedAt: NOW - DAY }
export const battery = (level: number | null, over: Record<string, unknown> = {}): Slices => ({
  battery: { level, lastUpdated: NOW - MINUTE, ...over },
  'device-status': online,
})
export const offlineFor = (ms: number): Slices => ({
  'device-status': { online: false, lastChangedAt: NOW - ms },
})
export const consumables = (...items: readonly Record<string, unknown>[]): Slices => ({
  consumables: { items: items.map((item) => ({ label: item['key'], ...item })), lastChangedAt: 1 },
  'device-status': online,
})

export const STANDING: NcStandingState = {
  batteryLowPercent: 20,
  batteries: [],
  consumables: [],
  nodesDown: [],
  updates: [],
}

export const location = (
  id: string,
  type: string,
  over: Partial<StorageLocation> = {},
): StorageLocation => ({
  id,
  type,
  displayName: id,
  providerId: 'filesystem-storage',
  config: {},
  isSystem: false,
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

export interface WorldOptions {
  readonly devices?: readonly TestDevice[]
  /** `throws` = the read fails, `hangs` = it never ends, `null` = it is not installed. */
  readonly standing?: NcStandingState | 'throws' | 'hangs' | null
  readonly directory?: NodeDirectory | 'throws' | 'hangs'
  readonly locations?: readonly StorageLocation[] | 'throws' | 'hangs'
  readonly recordings?: RecordingFleetState | 'throws' | 'hangs'
  /** What the analysis of each node answers. */
  readonly loads?: Readonly<Record<string, unknown>>
  readonly houseFails?: boolean
  readonly figuresOf?: HealthPorts['figuresOf']
  /** Absent = an administrator; else the devices a restricted person sees. */
  readonly sees?: readonly number[]
  /** Runs while the nodes are being read. */
  readonly duringRead?: () => void
}

export interface World {
  readonly provider: IDeviceTilesProvider
  readonly caller: CapCaller
  /** The sources asked, in order. */
  readonly asked: string[]
  readonly warned: string[]
  /** The person stops being an administrator (and sees nothing). */
  readonly demote: () => void
}

const scopesFor = (ids: readonly number[]): UserScope[] => [
  { type: 'capability', target: 'hero-layout', access: ['view'] },
  { type: 'device', selector: { kind: 'ids', ids: [...ids] }, access: ['view'] },
]

/** Time stands still, and a wait runs out at the next turn of the loop. */
const clock: SharedReadClock = {
  now: () => NOW,
  after: (ms, run) => {
    const timer = setTimeout(run, ms < 1_000 ? 0 : 20)
    return () => clearTimeout(timer)
  },
}

export function world(options: WorldOptions = {}): World {
  const asked: string[] = []
  const warned: string[] = []
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message) => void warned.push(message),
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  const answer = async <T>(name: string, value: T | 'throws' | 'hangs'): Promise<T> => {
    asked.push(name)
    if (value === 'throws') throw new Error(`${name} failed`)
    if (value === 'hangs') return new Promise<T>(() => undefined)
    return value
  }
  const devices = options.devices ?? []
  const not = (): never => {
    throw new Error('a widget read never asks this')
  }
  const manager: DeviceManagerPort = {
    getLinkedDevices: not,
    setTileChoice: not,
    getBindings: not,
    getDeviceStatusAggregate: not,
    getDeviceStatusAggregateBatch: not,
    getRoleDisplayDefaults: not,
    getDevice: not,
    getWireableFields: not,
    getBindingsBatch: async ({ deviceIds }) =>
      devices
        .filter(({ id }) => deviceIds.includes(id))
        .map(({ id, slices }) => ({
          deviceId: id,
          entries: Object.keys(slices ?? {}).map((capName) => ({ capName })),
        })),
  }
  const { standing = STANDING } = options
  const health: HealthPorts = {
    ...NO_HEALTH_PORTS,
    standing: () =>
      standing === null ? null : { getStandingState: () => answer('standing', standing) },
    directory: heldRead(
      'nodes',
      () => {
        options.duringRead?.()
        return answer('nodes', options.directory ?? { nodes: [], complete: true })
      },
      { clock, logger },
    ),
    storage: () => ({
      listLocations: () => answer('storage', options.locations ?? []),
      listLocationDeclarations: async () => [{ id: 'recordings', displayName: 'Recordings' }],
    }),
    recordings: () => ({
      getFleetState: () =>
        answer(
          'recordings',
          options.recordings ?? { cameras: [], archiveComplete: true, lastDayBytes: null },
        ),
    }),
    runners: () => Object.keys(options.loads ?? {}),
    loadOf: (nodeId) => answer(`load ${nodeId}`, options.loads?.[nodeId]),
    ...(options.figuresOf === undefined ? {} : { figuresOf: options.figuresOf }),
  }
  let { sees } = options
  const provider = createDeviceTilesProvider({
    health,
    gridPresets: createGridPresets({ kind: () => null, logger }),
    widgetLibrary: createWidgetLibrary({ kind: () => null, logger }),
    catalogLookup: () => englishLookup,
    deviceManager: () => manager,
    actions: () => null,
    heroLayout: () => null,
    addonNames: () => new Map(),
    todayExtremes: { read: async () => null },
    clusterMetrics: { nodeMetric: not, pipelineMetric: not },
    coreBlocks: () => null,
    deviceList: () => ({
      listAll: async () => {
        if (options.houseFails === true) throw new Error('the list failed')
        return devices.map(({ slices: _slices, ...device }) => ({
          name: `Device ${String(device.id)}`,
          isCamera: false,
          disabled: false,
          online: true,
          type: 'sensor',
          ...device,
        }))
      },
      listAreas: async () => [
        { id: 'hall', name: 'Hall', type: 'room', parentId: null },
        { id: 'attic', name: 'Attic', type: 'room', parentId: null },
      ],
    }),
    deviceStates: () => ({
      getAllSnapshots: async () =>
        Object.fromEntries(
          devices.map(({ id, slices }) => [
            id,
            Object.fromEntries(
              Object.entries(slices ?? {}).flatMap(([cap, slice]) =>
                slice === null ? [] : [[cap, slice]],
              ),
            ),
          ]),
        ),
    }),
    deviceProvider: () => null,
    subject: async () =>
      sees === undefined
        ? { username: 'admin', isAdmin: true, scopes: [] }
        : { username: 'guest', isAdmin: false, scopes: scopesFor(sees) },
    logger,
    clock,
  })
  // The caller CLAIMS to be an administrator: only the role read now counts.
  const demote = (): void => {
    sees = []
  }
  return { provider, caller: { userId: 'u-1', isAdmin: true }, asked, warned, demote }
}
