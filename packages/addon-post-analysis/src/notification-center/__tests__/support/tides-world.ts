/**
 * The service every gate spec reads: tides, with a beach of the house and one of Anna's, and a
 * notification centre over it.
 */
import {
  defineService,
  describeService,
  type IScopedLogger,
  type NcRuleInput,
  NcRuleInputSchema,
  type NcServiceValueCondition,
  type ObjectEvent,
  type ServiceValueAnswer,
  type ServiceValueRef,
} from '@dominevo/types'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { NcArtifactIndex } from '../../artifact-index.js'
import type { NotificationCenterDeps } from '../../center-deps.js'
import { NotificationCenter } from '../../index.js'
import type { NcDispatcherDeps } from '../../dispatcher.js'
import { makeNcActionHandlers } from '../../nc-actions.js'
import type { NcServicesDoor } from '../../services-door.js'
import { makeFakeDeviceSettings } from '../fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './nc-test-deps.js'

export const T0 = 1_800_000_000_000
export const HOUR_MS = 3_600_000
export const LEVEL: ServiceValueRef = { service: 'tides', item: 'harbour', value: 'level' }
export const HIGH: NcServiceValueCondition = { ref: LEVEL, operator: 'gt', value: 2 }

export function answer(
  value: number | null,
  reason?: ServiceValueAnswer['reason'],
): ServiceValueAnswer {
  return {
    value,
    quantity: null,
    display: null,
    asOfMs: T0,
    freshUntilMs: T0 + HOUR_MS,
    ...(reason === undefined ? {} : { reason }),
  }
}

export interface World {
  now: number
  level: number | null
  down: boolean
  readonly reads: { readonly owner: string | undefined; readonly items: (string | undefined)[] }[]
  readonly door: NcServicesDoor
}

const TIDES = defineService({
  id: 'tides',
  name: 'Tides',
  icon: 'waves',
  item: { noun: 'beach', owners: ['house', 'person'] },
  staleAfterMs: HOUR_MS,
  values: [{ id: 'level', kind: 'number', quantity: 'length', label: 'Level', icon: 'waves' }],
})

/** A service with a beach of the house and one of Anna's. */
export function tides(): World {
  const world: World = {
    now: T0,
    level: 3,
    down: false,
    reads: [],
    door: {
      describe: async () => ({
        complete: true,
        services: [describeService(TIDES, () => false)],
      }),
      listItems: async () => ({ items: [{ id: 'harbour', name: 'Harbour', owner: 'house' }] }),
      read: async (owner, refs) => {
        if (world.down) throw new Error('hub gone')
        world.reads.push({ owner, items: refs.map(({ item }) => item) })
        return refs.map(({ item }) => {
          if (item === 'cove' && owner !== 'anna') return answer(null, 'not-visible')
          return answer(world.level, world.level === null ? 'expired' : undefined)
        })
      },
    },
  }
  return world
}

/** Anna's own beach: anybody else is told it is not there. */
export const COVE: NcServiceValueCondition = { ...HIGH, ref: { ...LEVEL, item: 'cove' } }
export const ROOT = { userId: 'root', isAdmin: true }
export const ANNA = { userId: 'anna', isAdmin: false }

export function ruleInput(serviceValue?: NcServiceValueCondition, over: Partial<NcRuleInput> = {}) {
  return NcRuleInputSchema.parse({
    name: 'someone at high tide',
    delivery: 'immediate',
    targets: [{ targetId: 't1' }],
    conditions: { classes: ['person'], ...(serviceValue === undefined ? {} : { serviceValue }) },
    ...over,
  })
}

/** An event source: it rings who listens, and nobody who stopped. */
export class Bell<Args extends readonly unknown[]> {
  private readonly listeners = new Set<(...args: Args) => void>()

  readonly subscribe = (listener: (...args: Args) => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  ring(...args: Args): void {
    for (const listener of this.listeners) listener(...args)
  }
}

export interface TidesCenterOptions {
  readonly events?: readonly ObjectEvent[]
  readonly stored?: ReturnType<typeof makeNcRecords>
  readonly logger?: IScopedLogger
  /** What rings while the centre listens. */
  readonly serviceChanged?: Bell<[data: unknown]>
  readonly servicesReady?: Bell<[]>
  /** The pictures every track owns. */
  readonly media?: () => Awaited<ReturnType<NcDispatcherDeps['getMediaForOwner']>>
  /** What else the centre is given, or gets in place of the above. */
  readonly over?: Partial<NotificationCenterDeps>
}

/** Started, with both write routes over it. Whoever opens it stops it. */
export async function openTidesCenter(world: World, options: TidesCenterOptions = {}) {
  const { events = [], stored = makeNcRecords(), logger = makeSilentLogger() } = options
  let filed = 0
  const artifacts = new NcArtifactIndex({
    records: stored.records,
    logger,
    release: async () => true,
    retentionMs: 1_000 * HOUR_MS,
    ruleOf: (ruleId) => made.ruleStore.get(ruleId),
    now: () => world.now,
  })
  const made = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: stored.records,
    logger,
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => [
        { id: 't1', addonId: 'notifiers', name: 'Phone', kind: 'phone', enabled: true },
        { id: 't2', addonId: 'notifiers', name: 'Tablet', kind: 'phone', enabled: true },
        {
          id: 't3',
          addonId: 'notifiers',
          name: 'Bobs phone',
          kind: 'phone',
          enabled: true,
          ownerUserId: 'bob',
        },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => options.media?.() ?? [],
      renderEventMedia: async () => ({ gif: null, mp4: null }),
      getDeviceName: async () => 'Garden',
      indexArtifact: async (bytes, mime, meta) => {
        filed += 1
        const id = `picture-${filed}`
        const record = { ...meta, id, mime, sizeBytes: bytes.byteLength, ownerRecordId: `o-${id}` }
        return { artifactId: (await artifacts.record(record))?.id ?? null }
      },
    },
    listObjectEventsSince: async () => events,
    listRecentTracks: async () => [],
    services: world.door,
    subscribeServiceChanged: (options.serviceChanged ?? new Bell<[data: unknown]>()).subscribe,
    subscribeServicesReady: (options.servicesReady ?? new Bell<[]>()).subscribe,
    now: () => world.now,
    drainIntervalMs: 5,
    ruleReloadIntervalMs: HOUR_MS,
    ...options.over,
  })
  await made.start({ evaluation: true })
  const viewer = makeNcActionHandlers({
    ruleStore: made.ruleStore,
    ruleAiStore: made.ruleAiStore,
    logger,
    listCallerTargetIds: async () => ['t1'],
    discardPending: (ruleId, userId) => made.discardPending(ruleId, userId),
    snooze: {
      list: () => [],
      create: (input, caller) => made.createSnooze(input, caller),
      cancel: () => Promise.resolve(),
    },
    serviceValues: made.serviceValues,
    artifacts,
    listOwnHistory: (own, query) => made.listOwnHistory(own, query),
    listTrackGroups: (query, userId) => made.listTrackGroups(query, userId),
    injectTestEvent: (input, testedBy) => made.injectTestEvent(input, { testedBy }),
    testStateSummary: (rule, serviceReading) => made.testStateSummary(rule, serviceReading),
    ruleStatus: {
      forRule: (rule) => made.ruleStatusFor(rule),
      forTimelapseRule: () => Promise.reject(new Error('unused')),
    },
  })
  return { made, provider: made.buildProvider(), viewer, artifacts }
}
