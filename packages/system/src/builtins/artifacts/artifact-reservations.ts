/**
 * The ids handed out before their body exists (D1334). The row is stored, so a phone is told "still
 * being made" across a restart of this process, and the clock ends it: past `giveUpAtMs` it reads as
 * given up whether or not anybody wrote that down.
 */
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_RESERVATION_MAX_MS,
  type ArtifactMime,
  type ArtifactOwner,
  type ArtifactReadPolicy,
  type ArtifactReservation,
  type IScopedLogger,
  type RecordKindHandle,
} from '@dominevo/types'

export interface ArtifactReservationsDeps {
  readonly rows: RecordKindHandle<ArtifactReservation>
  readonly now: () => number
  readonly logger: IScopedLogger
  readonly newId: () => string
}

export interface NewReservation {
  readonly owner: ArtifactOwner
  readonly read: ArtifactReadPolicy
  readonly createdBy: string
  readonly deviceId: number
  readonly mime: ArtifactMime
  readonly readyAtMs: number
  readonly giveUpAtMs: number
}

/** How a reserved id stands now. `filled`: its body arrived, the artifact row says the rest. */
export type ReservationStanding =
  | { readonly state: 'making'; readonly readyAtMs: number; readonly giveUpAtMs: number }
  | { readonly state: 'filled' }
  | { readonly state: 'gone' }

function isSameOwner(a: ArtifactOwner, b: ArtifactOwner): boolean {
  return a.addonId === b.addonId && a.kind === b.kind && a.recordId === b.recordId
}

/** Reservations of one device removed per page. */
const REMOVE_PAGE = 200

export class ArtifactReservations {
  constructor(private readonly deps: ArtifactReservationsDeps) {}

  /** The id of a body still to come, or null when its window is not a window ahead of now. */
  async reserve(input: NewReservation): Promise<string | null> {
    const now = this.deps.now()
    const { readyAtMs, giveUpAtMs, deviceId } = input
    if (
      giveUpAtMs <= now ||
      readyAtMs > giveUpAtMs ||
      giveUpAtMs - now > ARTIFACT_RESERVATION_MAX_MS
    ) {
      this.deps.logger.warn('artifact reservation refused: bad window', {
        tags: { deviceId },
        meta: { owner: input.owner, readyInMs: readyAtMs - now, giveUpInMs: giveUpAtMs - now },
      })
      return null
    }
    const id = this.deps.newId()
    await this.deps.rows.put({ id, data: { ...input, id, createdAt: now, state: 'making' } })
    this.deps.logger.info('artifact reserved', {
      tags: { deviceId },
      meta: { id, owner: input.owner, mime: input.mime, giveUpInMs: giveUpAtMs - now },
    })
    return id
  }

  /** The stored reservation, or null for an id nobody reserved. A failed read throws. */
  async find(id: string): Promise<ArtifactReservation | null> {
    if (!ARTIFACT_ID_PATTERN.test(id)) return null
    return (await this.deps.rows.get(id))?.data ?? null
  }

  standingOf({ state, readyAtMs, giveUpAtMs }: ArtifactReservation): ReservationStanding {
    if (state !== 'making') return { state }
    return giveUpAtMs <= this.deps.now() ? { state: 'gone' } : { state, readyAtMs, giveUpAtMs }
  }

  /** The reservation a body of `owner` about `deviceId` may still fill; null when there is none. */
  async open(
    id: string,
    owner: ArtifactOwner,
    deviceId: number,
  ): Promise<ArtifactReservation | null> {
    const found = await this.find(id)
    if (found === null || this.standingOf(found).state !== 'making') return null
    return isSameOwner(found.owner, owner) && found.deviceId === deviceId ? found : null
  }

  async filled(id: string): Promise<void> {
    await this.deps.rows.patch(id, { state: 'filled' })
  }

  /** Mark a reserved id as one whose body will not come. False when `owner` did not reserve it. */
  async giveUp(id: string, owner: ArtifactOwner): Promise<boolean> {
    const found = await this.find(id)
    if (found === null || !isSameOwner(found.owner, owner)) return false
    if (found.state === 'gone') return true
    await this.deps.rows.patch(id, { state: 'gone' })
    this.deps.logger.info('artifact reservation given up', {
      tags: { deviceId: found.deviceId },
      meta: { id, owner: found.owner, afterMs: this.deps.now() - found.createdAt },
    })
    return true
  }

  async removeDevice(deviceId: number): Promise<void> {
    const page = await this.deps.rows.query({ where: { deviceId }, limit: REMOVE_PAGE })
    if (page.records.length === 0) return
    if (page.records.length >= REMOVE_PAGE) {
      this.deps.logger.warn('artifact reservations: removal page full, the rest end by their age', {
        tags: { deviceId },
        meta: { limit: REMOVE_PAGE },
      })
    }
    await this.deps.rows.deleteMany(page.records.map((record) => record.id))
  }
}
