/**
 * A real notification centre over a records world that outlives it, with the
 * clock, the nodes' running versions and the cluster-update job under the
 * spec's control. What is asserted is what was SENT.
 */
import type {
  ClusterUpdateJob,
  InMemoryRecords,
  IScopedLogger,
  NcSystemEventKind,
  RecordsAccess,
  SystemEvent,
} from '@dominevo/types'
import { createEvent, DeviceType, NcRuleInputSchema } from '@dominevo/types'
import { vi } from 'vitest'
import { makeDeviceStateChangedEvent } from '../../../__tests__/support/events.js'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../../index.js'
import { NODE_LIVENESS_HOLDOFF_MS } from '../../liveness-holdoff.js'
import { ncDurableRecordKinds } from '../../nc-durable-record-kinds.js'
import { resolvePruneWindows } from '../../prune-windows.js'
import { makeFakeDeviceSettings } from '../fake-device-settings.js'
import { makeNcRecords, ncTable } from './nc-test-deps.js'

export const SERVER = '@dominevo/server'
export const MINUTE = 60_000
/** A rule on every kind an update used to be announced under. */
export const UPDATE_KINDS: readonly NcSystemEventKind[] = [
  'server-update-available',
  'addon-update-available',
  'server-updated',
  'addon-updated',
  'node-updating',
  'node-offline',
  'node-online',
]
/** A rule on what a restart moves (one family per rule). */
export const DEVICE_KINDS: readonly NcSystemEventKind[] = [
  'device-offline',
  'device-online',
  'recording-stalled',
  'recording-healthy',
]

const NAMES: Readonly<Record<string, string>> = {
  hub: 'Hub',
  'agent-a': 'Agent A',
  'agent-b': 'Agent B',
  'agent-c': 'Agent C',
}

export interface SentMessage {
  readonly title: string
  readonly body: string
  readonly priority: number
}

export class RolloutWorld {
  readonly sent: SentMessage[] = []
  /** The target of each sent message, in the same order. */
  readonly reached: string[] = []
  /** The targets whose push service answers nothing but errors. */
  readonly pushDown = new Set<string>()
  /** What each node RUNS; a node missing here cannot be read. */
  readonly running = new Map<string, string>()
  /** The addon versions each node has; what a spec announces as available is installed at 1.0.0. */
  readonly addons = new Map<string, Map<string, string>>()
  /** Nodes that do not answer: the route then answers an empty list, throws, or hangs. */
  readonly silentNodes = new Map<string, 'empty' | 'throws' | 'hangs'>()
  /** Every question about the addons of a node, answered or not. */
  readonly addonQuestions: string[] = []
  /** Runs while a node is being asked, before it answers. */
  duringAddonQuestion: (() => void) | null = null
  /** The info lines of the centre. */
  readonly infos: string[] = []
  /** The readable name each package declares. */
  readonly packageNames = new Map<string, string>()
  job: ClusterUpdateJob | null = null
  jobReadable = true
  /** The node directory answers; `false` = it cannot be read. */
  directoryAnswers = true
  /** The outbox refuses every write; every other record is stored. */
  outboxRefuses = false
  readonly records: InMemoryRecords = makeNcRecords()
  private center: NotificationCenter | null = null

  static async start(
    at: string,
    kinds: readonly NcSystemEventKind[] = UPDATE_KINDS,
    /** Laid over the rule every spec uses. */
    rule: Readonly<Record<string, unknown>> = {},
  ): Promise<RolloutWorld> {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(at))
    const world = new RolloutWorld()
    const center = await world.boot()
    await center.buildProvider().createRule({
      caller: { userId: 'admin', isAdmin: true },
      rule: NcRuleInputSchema.parse({
        name: 'System',
        delivery: 'system-event',
        groupWithinSec: 0,
        priority: 4,
        conditions: { systemEvent: { kinds: [...kinds] } },
        systemEventDelivery: { mode: 'instant' },
        targets: [{ targetId: 'target-1' }],
        media: { image: 'none' },
        throttle: { cooldownSec: 0, scope: 'rule-device' },
        ...rule,
      }),
    })
    return world
  }

  private logger(): IScopedLogger {
    const logger: IScopedLogger = {
      ...makeSilentLogger(),
      info: (message) => void this.infos.push(message),
      child: () => logger,
      withTags: () => logger,
    }
    return logger
  }

  /** The operator puts words of his own in place of shipped ones. */
  async word(texts: Readonly<Record<string, string>>): Promise<void> {
    await this.center?.textCatalogEditor.setOverrides('en', texts)
  }

  /** The running centre. */
  current(): NotificationCenter {
    if (this.center === null) throw new Error('the centre is stopped')
    return this.center
  }

  removeNode(nodeId: string): void {
    this.center?.removeNodeData(nodeId)
  }

  /** The process that runs the centre starts (again), over the same records. */
  async boot(): Promise<NotificationCenter> {
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: this.outboxGate(this.records.records),
      logger: this.logger(),
      nodeLivenessHoldoffMs: NODE_LIVENESS_HOLDOFF_MS,
      dispatcher: {
        listTargets: async () => [
          { id: 'target-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
          {
            id: 'target-2',
            addonId: 'notifiers',
            name: 'other phone',
            kind: 'ntfy',
            enabled: true,
            ownerUserId: 'user-2',
          },
        ],
        send: async (input) => {
          if (this.pushDown.has(input.targetId)) return { success: false, error: 'push is down' }
          this.reached.push(input.targetId)
          const { title, body, priority } = input.notification
          this.sent.push({ title: title ?? '', body: body ?? '', priority: priority ?? 3 })
          return { success: true }
        },
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'Camera',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        { deviceId: 7, type: DeviceType.Camera, name: 'Camera 7', isCamera: true },
      ],
      pruneWindows: async () => resolvePruneWindows({}),
      readNodeDirectory: async () => {
        if (!this.directoryAnswers) throw new Error('node directory not reachable')
        return {
          nodes: Object.entries(NAMES).map(([id, name]) => ({ id, name, isOnline: true })),
          complete: true,
        }
      },
      readPackageNames: async () => ({ names: this.packageNames, complete: true }),
      readSiteReading: async () => ({ location: null, timeZone: 'Europe/Rome' }),
      readRunningServerVersion: async (nodeId) => {
        const version = this.running.get(nodeId)
        if (version === undefined) throw new Error('node not reachable')
        return version
      },
      readInstalledAddons: async (nodeId) => {
        this.addonQuestions.push(nodeId)
        const answer = new Map(this.addons.get(nodeId))
        this.duringAddonQuestion?.()
        const silence = this.silentNodes.get(nodeId)
        if (silence === 'throws') throw new Error('node not reachable')
        if (silence === 'hangs') return new Promise(() => undefined)
        return silence === 'empty' ? new Map() : answer
      },
      readClusterUpdateJob: async () => {
        if (!this.jobReadable) throw new Error('hub not reachable')
        return this.job
      },
      drainIntervalMs: 1_000,
      ruleReloadIntervalMs: 30_000,
    })
    this.center = center
    await center.start({ evaluation: true })
    await center.whenHydrated()
    return center
  }

  /** The records door, with an outbox the spec can make refuse. */
  private outboxGate(access: RecordsAccess): RecordsAccess {
    const refuse = (): void => {
      if (this.outboxRefuses) throw new Error('outbox store refused the write')
    }
    const kind: RecordsAccess['kind'] = (definition) => {
      const handle = access.kind(definition)
      if (definition.name !== ncDurableRecordKinds.outbox.name) return handle
      const put = handle.put.bind(handle)
      handle.put = async (input) => {
        refuse()
        return put(input)
      }
      return handle
    }
    return new Proxy(access, {
      get: (target, key) => {
        if (key === 'kind') return kind
        const value: unknown = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }

  /** What a phone shows of each queued message while it is closed; `undefined` = its words. */
  closed(): readonly unknown[] {
    return [...ncTable(this.records, 'outbox').values()].map((row) => {
      const payload = row['payload']
      return typeof payload === 'object' && payload !== null && 'closed' in payload
        ? payload.closed
        : undefined
    })
  }

  /** What each queued message is drawn with, as text; `undefined` = its words alone. */
  drawings(): readonly (string | undefined)[] {
    return [...ncTable(this.records, 'outbox').values()].map((row) => {
      const payload = row['payload']
      if (typeof payload !== 'object' || payload === null || !('content' in payload)) {
        return undefined
      }
      return JSON.stringify(payload.content)
    })
  }

  async stop(): Promise<void> {
    await this.center?.stop()
    this.center = null
  }

  async pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms)
  }

  private emit(event: SystemEvent): void {
    this.center?.onSystemEvent(event)
  }

  updating(nodeId: string, fromVersion: string, toVersion: string): void {
    this.emit(
      createEvent(
        'system.restarting',
        { type: 'agent', id: nodeId },
        {
          kind: 'framework-update',
          requestedAt: Date.now(),
          packageName: SERVER,
          fromVersion,
          toVersion,
          nodeId,
        },
      ),
    )
  }

  landed(nodeId: string, fromVersion: string, toVersion: string, runningVersion = toVersion): void {
    this.emit(
      createEvent(
        'system.restart-completed',
        { type: 'agent', id: nodeId },
        {
          kind: 'framework-update',
          requestedAt: Date.now(),
          packageName: SERVER,
          fromVersion,
          toVersion,
          nodeId,
          runningVersion,
        },
      ),
    )
  }

  /** The node has this version now, and nobody says so: what a server update does on an agent. */
  installAddon(packageName: string, version: string, nodeId: string): void {
    const addons = this.addons.get(nodeId) ?? new Map<string, string>()
    addons.set(packageName, version)
    this.addons.set(nodeId, addons)
  }

  addonUpdated(packageName: string, fromVersion: string, toVersion: string, nodeId: string): void {
    this.installAddon(packageName, toVersion, nodeId)
    this.emit(
      createEvent(
        'addon.updated',
        { type: 'core', id: 'addon-package-service' },
        { addonId: packageName, packageName, fromVersion, toVersion, agent: nodeId },
      ),
    )
  }

  available(
    target: 'server' | 'addon',
    packageName: string,
    latestVersion: string,
    nodeIds: readonly string[],
  ): void {
    for (const nodeId of target === 'addon' ? nodeIds : []) {
      if (this.addons.get(nodeId)?.has(packageName) !== true) {
        this.installAddon(packageName, '1.0.0', nodeId)
      }
    }
    this.emit(
      createEvent(
        'update.available',
        { type: 'core', id: 'update-availability' },
        {
          target,
          packageName,
          currentVersion: '1.0.0',
          latestVersion,
          packages: nodeIds.map((nodeId) => ({
            packageName,
            currentVersion: '1.0.0',
            latestVersion,
            nodeId,
          })),
        },
      ),
    )
  }

  /** One list with several addons; what the node has installed is left to the spec. */
  availableList(nodeId: string, packageNames: readonly string[], latestVersion: string): void {
    this.emit(
      createEvent(
        'update.available',
        { type: 'core', id: 'update-availability' },
        {
          target: 'addon',
          packageName: packageNames[0] ?? '',
          currentVersion: '1.0.0',
          latestVersion,
          packages: packageNames.map((packageName) => ({
            packageName,
            currentVersion: '1.0.0',
            latestVersion,
            nodeId,
          })),
        },
      ),
    )
  }

  /** The image check of a node. `released: false`: an older server, which compares with npm. */
  image(
    nodeId: string,
    currentVersion: string,
    latestVersion: string,
    { released = true, news = true }: { released?: boolean; news?: boolean } = {},
  ): void {
    const pkg = { packageName: 'dominevo-wrapper', currentVersion, latestVersion, nodeId }
    const mark = released ? { releasedImage: true as const } : {}
    const source = { type: 'core' as const, id: 'wrapper-update-check' }
    this.emit(
      news
        ? createEvent('update.available', source, {
            target: 'wrapper',
            ...pkg,
            packages: [pkg],
            wrapperKind: 'docker',
            ...mark,
          })
        : createEvent('update.snapshot', source, {
            target: 'wrapper',
            nodeId,
            packages: [pkg],
            ...mark,
          }),
    )
  }

  /** A check of a node that has no news: the whole list of what is behind there now. */
  checked(
    target: 'server' | 'addon' | 'wrapper',
    nodeId: string,
    packages: readonly {
      readonly packageName: string
      readonly currentVersion: string
      readonly latestVersion: string
    }[],
  ): void {
    this.emit(
      createEvent(
        'update.snapshot',
        { type: 'core', id: 'update-availability' },
        { target, nodeId, packages: packages.map((pkg) => ({ ...pkg, nodeId })) },
      ),
    )
  }

  agent(nodeId: string, online: boolean): void {
    this.emit(
      createEvent(
        online ? 'agent.online' : 'agent.offline',
        { type: 'core', id: 'agent-registry' },
        online ? { agentId: nodeId } : { agentId: nodeId, reason: 'shutdown' },
      ),
    )
  }

  /** The device-status slice the hub's mirror publishes. */
  deviceStatus(
    deviceId: number,
    slice: { readonly online: boolean; readonly presumed?: true; readonly unknown?: true },
  ): void {
    this.emit(
      makeDeviceStateChangedEvent(deviceId, 'device-status', {
        ...slice,
        lastChangedAt: Date.now(),
      }),
    )
  }

  recordingStalled(deviceId: number, sinceStart?: true): void {
    this.emit(
      createEvent(
        'recording.health.stalled',
        { type: 'device', id: deviceId },
        {
          deviceId,
          idleMs: 5 * MINUTE,
          thresholdMs: 3 * MINUTE,
          ...(sinceStart === true ? { sinceStart } : {}),
        },
      ),
    )
  }

  recordingHealthy(deviceId: number): void {
    this.emit(createEvent('recording.health.ok', { type: 'device', id: deviceId }, { deviceId }))
  }
}

/** One node after another, the way an operator (or a job) updates a cluster. */
export async function rollNode(
  world: RolloutWorld,
  nodeId: string,
  toVersion: string,
  fromVersion = '1.2.499',
): Promise<void> {
  world.updating(nodeId, fromVersion, toVersion)
  if (nodeId !== 'hub') world.agent(nodeId, false)
  await world.pass(MINUTE)
  world.running.set(nodeId, toVersion)
  if (nodeId !== 'hub') world.agent(nodeId, true)
  world.landed(nodeId, fromVersion, toVersion)
  await world.pass(MINUTE)
}
