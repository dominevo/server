/**
 * Wires the places cap, the crossing engine and its inputs: `location`
 * status changes in, `place-entered` / `place-left` and the presence verdict out.
 */
import {
  type IEventBus,
  type IScopedLogger,
  type RecordsAccess,
  EventCategory,
  emitAddonEvent,
} from '@dominevo/types'
import { MembershipStore } from './membership-store.js'
import { placeEvents } from './place-events.js'
import { PlaceStore, type MapSettingsValues } from './place-store.js'
import { PlacesEngine, locationUpdateOf } from './places-engine.js'

export interface PlacesWiringDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly eventBus: IEventBus
  readonly readMapSettings: () => Promise<MapSettingsValues>
  readonly isPersonalDevice: (deviceId: number) => Promise<boolean | null>
  /** Write the `presence` slice of a device. */
  readonly writePresenceSlice: (
    deviceId: number,
    slice: Readonly<Record<string, unknown>>,
  ) => Promise<void>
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
    readMapSettings: deps.readMapSettings,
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
        location: state === 'not_home' ? null : state,
        gps: null,
        lastChangedAt: now(),
      }),
    isPersonalDevice: deps.isPersonalDevice,
    logger,
  })
  engineRef.current = engine
  engine.start().catch((error: unknown) => {
    logger.warn('places engine could not read the places at start', {
      meta: { error: error instanceof Error ? error.message : String(error) },
    })
  })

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
  return { provider: store, stop: unsubscribe }
}
