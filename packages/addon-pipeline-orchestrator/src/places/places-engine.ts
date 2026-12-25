/**
 * The places engine: turns `location` status changes into `place-entered` /
 * `place-left` events and a presence verdict.
 *
 * Events are telemetry (D8): the membership is persisted, and the FIRST fix a
 * device reports after the process starts only re-derives it, silently — a
 * dropped or slept-through crossing never leaves presence wrong, and a restart
 * never repeats `place-entered`.
 */
import {
  type IScopedLogger,
  type LocationStatus,
  LocationStatusSchema,
  type Place,
  type PlaceMembership,
} from '@dominevo/types'
import {
  type Crossing,
  type MembershipState,
  dropVanishedPlaces,
  evaluateFix,
  presenceOf,
} from './crossing.js'
import type { MembershipBody, MembershipStore } from './membership-store.js'

export type PlaceEventKind = 'place-entered' | 'place-left'

export interface PlaceEventPayload {
  readonly deviceId: number
  readonly placeId: string
  readonly placeName: string
  readonly fixAt: number
}

export interface PlacesEngineDeps {
  readonly listPlaces: () => Promise<readonly Place[]>
  readonly store: MembershipStore
  readonly emit: (kind: PlaceEventKind, payload: PlaceEventPayload) => void
  /** The `location` slice of a device as it is now; null = there is none. Throws when it cannot tell. */
  readonly readLocation: (deviceId: number) => Promise<LocationStatus | null>
  /** Write the presence verdict of a personal device. */
  readonly writePresence: (deviceId: number, state: string) => Promise<void>
  /** Null = the lookup could not tell (device unknown): asked again next time. */
  readonly isPersonalDevice: (deviceId: number) => Promise<boolean | null>
  readonly logger: IScopedLogger
}

export interface LocationUpdate {
  readonly deviceId: number
  readonly status: LocationStatus
}

/** The location update a `DeviceStateChanged` event carries, or null (other cap, or unreadable). */
export function locationUpdateOf(
  data: Readonly<Record<string, unknown>>,
  logger: IScopedLogger,
): LocationUpdate | null {
  if (data['capName'] !== 'location') return null
  const deviceId = data['deviceId']
  if (typeof deviceId !== 'number') return null
  const parsed = LocationStatusSchema.safeParse(data['slice'])
  if (!parsed.success) {
    logger.warn('location slice does not parse — ignored', {
      tags: { deviceId },
      meta: { issues: parsed.error.issues.map((i) => i.message) },
    })
    return null
  }
  return { deviceId, status: parsed.data }
}

/** The presence of a personal device whose position was forgotten: nobody knows where it is. */
export const PRESENCE_UNKNOWN = 'unknown'

const hasNoFix = (status: LocationStatus): boolean =>
  status.latitude === null || status.longitude === null

const EMPTY_STATE: MembershipState = { placeIds: [], lastFixAt: null }

export class PlacesEngine {
  private readonly personal = new Map<number, boolean>()
  /** Every place name ever seen, so a deleted place is still named in its `left`. */
  private readonly names = new Map<string, string>()
  private readonly chains = new Map<number, Promise<void>>()

  constructor(private readonly deps: PlacesEngineDeps) {}

  /** Learn the current place names. */
  async start(): Promise<void> {
    await this.places()
  }

  private async places(): Promise<readonly Place[]> {
    const places = await this.deps.listPlaces()
    for (const place of places) this.names.set(place.id, place.name)
    return places
  }

  /** Serialise the work of one device. */
  private serial(deviceId: number, work: () => Promise<void>): Promise<void> {
    const run = (this.chains.get(deviceId) ?? Promise.resolve()).then(work)
    const settled = run.catch(() => undefined)
    this.chains.set(deviceId, settled)
    return run
  }

  onLocation(deviceId: number, status: LocationStatus): Promise<void> {
    return this.serial(deviceId, () => this.applyFix(deviceId, status))
  }

  /** A place was added, edited or deleted: a device inside a vanished place has left it. */
  async onPlacesChanged(): Promise<void> {
    const places = await this.places()
    const known = await this.deps.store.all()
    await Promise.all(
      [...known.keys()].map((deviceId) =>
        this.serial(deviceId, async () => {
          const stored = await this.deps.store.get(deviceId)
          if (stored === null) return
          const prev: MembershipState = { placeIds: stored.placeIds, lastFixAt: stored.lastFixAt }
          const crossing = dropVanishedPlaces(prev, places)
          if (crossing.next === prev) return
          await this.commit(deviceId, stored, crossing, places, prev.lastFixAt ?? Date.now(), true)
        }),
      ),
    )
  }

  /**
   * Forget the devices whose location is empty now: the state change that said so can be lost
   * (D8), and the presence would keep the last place of a former owner. A location that does not
   * answer, or that a device does not have, forgets nothing (D49).
   */
  async reconcile(): Promise<void> {
    for (const deviceId of (await this.deps.store.all()).keys()) {
      try {
        const status = await this.deps.readLocation(deviceId)
        if (status !== null && hasNoFix(status)) await this.onLocation(deviceId, status)
      } catch (error: unknown) {
        this.deps.logger.warn('place membership not checked against the location of the device', {
          tags: { deviceId },
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      }
    }
  }

  async getMembership(deviceId: number): Promise<PlaceMembership> {
    const stored = await this.deps.store.get(deviceId)
    if (stored === null) return { placeIds: [], lastFixAt: null, presence: null }
    return {
      placeIds: [...stored.placeIds],
      lastFixAt: stored.lastFixAt,
      presence: stored.presence,
    }
  }

  /**
   * The position of a personal device was forgotten (its owner changed, D1250): the row goes, so
   * the next verdict is written even when it is the same place. A failed write keeps the row, and
   * the reconcile does it again. Any other device only lost its fix for a while.
   */
  private async forget(deviceId: number): Promise<void> {
    const known = (await this.deps.store.get(deviceId)) !== null
    if (!known || (await this.isPersonal(deviceId)) !== true) {
      this.deps.logger.debug('location without a fix ignored: there is no place to forget', {
        tags: { deviceId },
      })
      return
    }
    try {
      await this.deps.writePresence(deviceId, PRESENCE_UNKNOWN)
    } catch (error: unknown) {
      this.deps.logger.warn('presence not forgotten: retried at the next reconcile', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return
    }
    await this.deps.store.delete(deviceId)
    this.deps.logger.info('place membership forgotten: the device has no position any more', {
      tags: { deviceId },
    })
  }

  private async applyFix(deviceId: number, status: LocationStatus): Promise<void> {
    if (hasNoFix(status)) return this.forget(deviceId)
    const places = await this.places()
    const stored = await this.deps.store.get(deviceId)
    const prev: MembershipState =
      stored === null ? EMPTY_STATE : { placeIds: stored.placeIds, lastFixAt: stored.lastFixAt }
    const crossing = evaluateFix(prev, status, places)
    if (crossing.next === prev) {
      this.deps.logger.debug(
        'location fix ignored: it decides nothing (stale, no coordinates, or too coarse)',
        {
          tags: { deviceId },
          meta: { fixAt: status.fixAt, accuracy: status.accuracy },
        },
      )
      return
    }
    // Silence is for the very first fix ever (nothing stored); a stored row is
    // diffed even on the first fix after a restart, so a crossing made while the
    // hub was down is still reported.
    const firstEver = stored === null
    await this.commit(deviceId, stored, crossing, places, status.fixAt ?? Date.now(), !firstEver)
    if (firstEver) {
      this.deps.logger.info('place membership recorded from the first fix, no events', {
        tags: { deviceId },
        meta: { placeIds: crossing.next.placeIds },
      })
    }
  }

  private async commit(
    deviceId: number,
    stored: MembershipBody | null,
    crossing: Crossing,
    places: readonly Place[],
    fixAt: number,
    emit: boolean,
  ): Promise<void> {
    const verdict = presenceOf(crossing.next, places)
    // The stored presence is what was last WRITTEN to the device, so a failed
    // write leaves it behind and the next decisive fix retries.
    let presence = stored?.presence ?? null
    if (verdict === null || verdict === presence) {
      presence = verdict ?? presence
    } else {
      const personal = await this.isPersonal(deviceId)
      if (personal === false) {
        presence = verdict
      } else if (personal === true) {
        try {
          await this.deps.writePresence(deviceId, verdict)
          presence = verdict
        } catch (error: unknown) {
          this.deps.logger.warn('presence verdict write failed — retried on the next fix', {
            tags: { deviceId },
            meta: { error: error instanceof Error ? error.message : String(error) },
          })
        }
      }
    }
    await this.deps.store.put(deviceId, {
      placeIds: [...crossing.next.placeIds],
      lastFixAt: crossing.next.lastFixAt,
      presence,
    })
    if (!emit) return
    for (const [kind, ids] of [
      ['place-entered', crossing.entered],
      ['place-left', crossing.left],
    ] as const) {
      for (const placeId of ids) {
        const placeName = this.names.get(placeId) ?? placeId
        this.deps.emit(kind, { deviceId, placeId, placeName, fixAt })
        this.deps.logger.info(kind, { tags: { deviceId }, meta: { placeId, placeName } })
      }
    }
  }

  /** Null = unknown right now (lookup failed or the device is not known): never cached. */
  private async isPersonal(deviceId: number): Promise<boolean | null> {
    const cached = this.personal.get(deviceId)
    if (cached !== undefined) return cached
    try {
      const answer = await this.deps.isPersonalDevice(deviceId)
      if (answer !== null) this.personal.set(deviceId, answer)
      return answer
    } catch (error: unknown) {
      this.deps.logger.warn('device type lookup failed — presence not written this time', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }
}
