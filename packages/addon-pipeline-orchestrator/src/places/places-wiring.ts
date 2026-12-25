/**
 * Wires the places cap, the crossing engine and its inputs: `location`
 * status changes in, `place-entered` / `place-left` and the presence verdict out.
 */
import {
  LocationStatusSchema,
  type IEventBus,
  type IScopedLogger,
  type RecordsAccess,
  EventCategory,
  emitAddonEvent,
} from '@dominevo/types'
import { NOT_HOME } from './crossing.js'
import { MembershipStore } from './membership-store.js'
import { placeEvents } from './place-events.js'
import { PlaceStore } from './place-store.js'
import { PlacesEngine, PRESENCE_UNKNOWN, locationUpdateOf } from './places-engine.js'

/** How often the memberships are checked against the locations: a lost state change waits this long. */
export const PLACES_RECONCILE_MS: number = 60 * 60 * 1000

/** The verdicts that name no place. */
const NO_PLACE: ReadonlySet<string> = new Set([NOT_HOME, PRESENCE_UNKNOWN])

export interface PlacesWiringDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly eventBus: IEventBus
  readonly isPersonalDevice: (deviceId: number) => Promise<boolean | null>
  /** Write the `presence` slice of a device. */
  readonly writePresenceSlice: (
    deviceId: number,
    slice: Readonly<Record<string, unknown>>,
  ) => Promise<void>
  /** The `location` slice of a device; null = it has none. */
  readonly readLocationSlice: (
    deviceId: number,
  ) => Promise<Readonly<Record<string, unknown>> | null>
  readonly now?: () => number
}

export interface PlacesWiring {
  readonly provider: PlaceStore
  stop(): void
}

export function startPlaces(deps: PlacesWiringDeps): PlacesWiring {
  const now = deps.now ?? Date.now
  const logger = deps.logger
  const engineRef: { current: PlacesEngine | null } = { current: null }
  const store = new PlaceStore({
    records: deps.records,
    logger,
    readMembership: (deviceId) =>
      engineRef.current === null
        ? Promise.resolve({ placeIds: [], lastFixAt: null, presence: null })
        : engineRef.current.getMembership(deviceId),
    onPlacesChanged: () => {
      engineRef.current?.onPlacesChanged().catch((error: unknown) => {
        logger.warn('place change could not be applied to device memberships', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      })
    },
  })
  const engine = new PlacesEngine({
    listPlaces: () => store.list(),
    store: new MembershipStore(deps.records),
    emit: (kind, payload) => emitAddonEvent(deps.eventBus, placeEvents[kind], payload),
    // The orchestrator is the presence OWNER for a PersonalDevice: the phone's
    // provider reports the fix, never a verdict. `location` and `gps` stay null
    // on purpose — the fix lives in the `location` cap, and a presence gps would
    // need an accuracy this verdict does not have (null, never 0).
    writePresence: (deviceId, state) =>
      deps.writePresenceSlice(deviceId, {
        state,
        location: NO_PLACE.has(state) ? null : state,
        gps: null,
        lastChangedAt: now(),
      }),
    readLocation: async (deviceId) => {
      const slice = await deps.readLocationSlice(deviceId)
      return slice === null ? null : LocationStatusSchema.parse(slice)
    },
    isPersonalDevice: deps.isPersonalDevice,
    logger,
  })
  engineRef.current = engine
  const reconcile = (): void => {
    engine.reconcile().catch((error: unknown) => {
      logger.warn('place memberships could not be checked against the locations', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
    })
  }
  engine.start().catch((error: unknown) => {
    logger.warn('places engine could not read the places at start', {
      meta: { error: error instanceof Error ? error.message : String(error) },
    })
  })
  reconcile()
  const timer = setInterval(reconcile, PLACES_RECONCILE_MS)
  timer.unref()

  const unsubscribe = deps.eventBus.subscribe(
    { category: EventCategory.DeviceStateChanged },
    (event) => {
      const data = event.data
      if (typeof data !== 'object' || data === null) return
      // The cheap gate first: every other cap's churn exits on the name compare.
      if (data['capName'] !== 'location') return
      const update = locationUpdateOf(data, logger)
      if (update === null) return
      engine.onLocation(update.deviceId, update.status).catch((error: unknown) => {
        logger.warn('location fix could not be applied', {
          tags: { deviceId: update.deviceId },
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      })
    },
  )
  return {
    provider: store,
    stop: () => {
      clearInterval(timer)
      unsubscribe()
    },
  }
}
