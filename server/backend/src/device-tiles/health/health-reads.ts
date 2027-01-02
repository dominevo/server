/**
 * The four reads of the phone widgets (planning#1667), and who is answered.
 *
 * Everybody reads what needs a hand among the devices they see. The system, the cluster and the
 * recordings are of an administrator: the role is the one the person has NOW, never what the
 * credential says, and nothing is read for anybody else. A link that shares a view is no person.
 */
import {
  type CatalogLookup,
  DEVICE_ATTENTION_FAMILIES,
  type IDeviceTilesProvider,
  type InferProvider,
  type IScopedLogger,
  type Locale,
  MODELS_LOCATION_TYPE,
  type NcStandingState,
  type NodeDirectory,
  type recordingArchiveCapability,
  type StorageLocation,
  SYSTEM_SUMMARY_WORST_MAX,
  SYSTEM_WIDGET_ROWS_MAX,
} from '@dominevo/types'
import type { FleetSnapshot } from '../fleet-snapshot.js'
import type { SharedReadClock } from '../shared-read.js'
import {
  clusterSummary,
  type NodeLoad,
  type RunnerLoad,
  RunnerLoadSchema,
} from './cluster-summary.js'
import { deviceAttention, judgedFamilies } from './device-attention.js'
import { type HeldRead, heldRead } from './held-read.js'
import type { NodeFigures } from './node-resources.js'
import { recordingSummary } from './recording-summary.js'
import { storageClasses } from './storage-space.js'
import { systemSummary } from './system-summary.js'
import { freshnessAt } from './widget-text.js'

type NoInput = Readonly<Record<string, never>>

/** Structural, so the real providers satisfy them as they are. `null` = not installed now. */
export interface HealthPorts {
  readonly standing: () => {
    getStandingState(input: NoInput): Promise<NcStandingState>
  } | null
  /** Held already: the widget values read the same list. */
  readonly directory: HeldRead<NodeDirectory>
  readonly storage: () => {
    listLocations(input: NoInput): Promise<readonly StorageLocation[]>
    listLocationDeclarations(): Promise<
      readonly { readonly id: string; readonly displayName: string }[]
    >
  } | null
  readonly recordings: () => Pick<
    InferProvider<typeof recordingArchiveCapability>,
    'getFleetState'
  > | null
  /** The nodes that run the analysis. */
  readonly runners: () => readonly string[]
  /** The load one of them tells of itself, as it came over the wire. */
  readonly loadOf: (nodeId: string) => Promise<unknown>
  readonly figuresOf: (nodeId: string) => NodeFigures
}

/** Who asks: their role now, and which devices they see. */
export interface HealthReader {
  readonly isAdmin: boolean
  readonly sees: (deviceId: number) => boolean
}

export interface HealthReadsDeps {
  readonly ports: HealthPorts
  readonly fleet: () => Promise<FleetSnapshot>
  /** Throws when the person cannot be read: nobody is answered unjudged. */
  readonly reader: (userId: string) => Promise<HealthReader>
  readonly catalogLookup: (locale: Locale) => CatalogLookup
  readonly defaultLocale: Locale
  readonly clock: SharedReadClock
  readonly logger: IScopedLogger
}

export type HealthReads = Pick<
  IDeviceTilesProvider,
  'getDeviceAttention' | 'getSystemSummary' | 'getClusterSummary' | 'getRecordingSummary'
>

const REFUSED = { status: 'refused', reason: 'not-admin' } as const

function present<T>(port: T | null, name: string): T {
  if (port === null) throw new Error(`${name} is not available`)
  return port
}

export function healthReads(deps: HealthReadsDeps): HealthReads {
  const { ports, clock } = deps
  const held = <T>(source: string, read: () => Promise<T>) => heldRead(source, read, deps)
  // The devices and their states for everybody: who asks is judged on each answer, after the hold.
  const fleet = held('devices', deps.fleet)
  const standing = held('notification-rules', async () =>
    present(ports.standing(), 'notification-rules').getStandingState({}),
  )
  const { directory } = ports
  const storage = held('storage', async () => {
    const port = present(ports.storage(), 'storage')
    const [rows, declarations] = await Promise.all([
      port.listLocations({}),
      port.listLocationDeclarations(),
    ])
    // One row per node on disks the other classes already tell, and one that is offline is no unread.
    const locations = rows.filter(({ type }) => type !== MODELS_LOCATION_TYPE)
    const names = new Map(declarations.map(({ id, displayName }) => [id, displayName]))
    return { locations, classes: storageClasses(locations, names) }
  })
  const recordings = held('recording-archive', async () =>
    present(ports.recordings(), 'recording-archive').getFleetState({}),
  )
  // Each node on its own wait and hold, so one that hangs is only its own gap: the orchestrator's
  // report waits for the slowest one, longer than a widget does.
  const loadReads = new Map<string, HeldRead<RunnerLoad>>()
  const loadOf = (nodeId: string): Promise<RunnerLoad | null> => {
    const known = loadReads.get(nodeId)
    if (known !== undefined) return known()
    const read = held(`pipeline-runner of ${nodeId}`, async () =>
      RunnerLoadSchema.parse(await ports.loadOf(nodeId)),
    )
    loadReads.set(nodeId, read)
    return read()
  }
  const loads = async (): Promise<readonly NodeLoad[]> => {
    const runners = ports.runners()
    for (const gone of loadReads.keys()) if (!runners.includes(gone)) loadReads.delete(gone)
    return Promise.all(runners.map(async (nodeId) => ({ nodeId, load: await loadOf(nodeId) })))
  }

  /**
   * `read` for an administrator. The role is read before, so nothing is gathered for anybody else,
   * and again after, so who loses it meanwhile is refused: what is held is never a way round it.
   */
  const forAdministrator = async <T>(
    caller: { readonly userId: string; readonly shareView?: true | undefined },
    read: () => Promise<(reader: HealthReader) => T>,
  ): Promise<T | typeof REFUSED> => {
    if (caller.shareView === true) return REFUSED
    if (!(await deps.reader(caller.userId)).isAdmin) return REFUSED
    const answer = await read()
    const reader = await deps.reader(caller.userId)
    return reader.isAdmin ? answer(reader) : REFUSED
  }

  return {
    getDeviceAttention: async (input) => {
      const [house, open] = await Promise.all([fleet(), standing()])
      // The rights are read after the house: what was taken away meanwhile is not shown.
      const { sees, isAdmin } = await deps.reader(input.caller.userId)
      const now = clock.now()
      return {
        ...freshnessAt(now),
        families: deviceAttention({
          fleet: house,
          sees,
          // The role the person has now, as for the reads of an administrator: never the claim.
          mayReset: isAdmin && input.caller.shareView !== true,
          standing: open,
          families: input.families ?? DEVICE_ATTENTION_FAMILIES,
          batteryPercent: input.batteryPercent,
          limit: input.limit ?? SYSTEM_WIDGET_ROWS_MAX,
          lookup: deps.catalogLookup(input.locale ?? deps.defaultLocale),
          now,
        }),
      }
    },

    getSystemSummary: ({ caller, locale }) =>
      forAdministrator(caller, async () => {
        const [house, open, nodes, stored] = await Promise.all([
          fleet(),
          standing(),
          directory(),
          storage(),
        ])
        return ({ sees }) => {
          const now = clock.now()
          const families = judgedFamilies({
            fleet: house,
            sees,
            standing: open,
            families: DEVICE_ATTENTION_FAMILIES,
            limit: SYSTEM_SUMMARY_WORST_MAX,
            lookup: deps.catalogLookup(locale ?? deps.defaultLocale),
            now,
          })
          return {
            status: 'ok' as const,
            ...freshnessAt(now),
            ...systemSummary({
              families,
              standing: open,
              directory: nodes,
              storage: stored?.classes ?? null,
            }),
          }
        }
      }),

    getClusterSummary: ({ caller }) =>
      forAdministrator(caller, async () => {
        const [house, open, nodes, load] = await Promise.all([
          fleet(),
          standing(),
          directory(),
          loads(),
        ])
        return () => ({
          status: 'ok' as const,
          ...freshnessAt(clock.now()),
          ...clusterSummary({
            directory: nodes,
            standing: open,
            figuresOf: ports.figuresOf,
            loads: load,
            camerasTotal: house === null ? null : camerasOf(house).size,
          }),
        })
      }),

    getRecordingSummary: ({ caller, limit }) =>
      forAdministrator(caller, async () => {
        const [house, state, stored] = await Promise.all([fleet(), recordings(), storage()])
        return () => {
          const now = clock.now()
          return {
            status: 'ok' as const,
            ...freshnessAt(now),
            ...recordingSummary({
              fleet: state,
              names: house === null ? null : camerasOf(house),
              storage: stored,
              limit: limit ?? SYSTEM_WIDGET_ROWS_MAX,
              now,
            }),
          }
        }
      }),
  }
}

const camerasOf = ({ devices }: FleetSnapshot): ReadonlyMap<number, { readonly name: string }> =>
  new Map([...devices].filter(([, { isCamera }]) => isCamera))
