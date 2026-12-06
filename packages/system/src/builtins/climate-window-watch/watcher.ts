/**
 * The runtime around {@link ClimateWindowWatch}: which climates exist, what each
 * links, the mode and contact states it holds in memory, and the one timer per
 * hold that raises the event at the deadline.
 *
 * State comes from the bus (`device.state-changed`, the CONFIRMED slice) and is
 * kept in memory; a read happens when the links are refreshed, never on the
 * event path, and a read that fails leaves the value unknown or as it was
 * (D49). Nothing here actuates a device.
 */
import { type IScopedLogger, errMsg } from '@dominevo/types'
import { ClimateWindowWatch, type HoldState } from './watch.js'

export const CLIMATE_CAP = 'climate-control'
export const CONTACT_CAP = 'contact'
/** The slice keys the watcher reads. */
const MODE_FIELD = 'mode'
const CONTACT_OPEN_FIELD = 'entryOpen'

export interface ClimateWindowOpenEvent {
  readonly deviceId: number
  readonly openContactIds: readonly number[]
  readonly openSinceMs: number
  readonly minutes: number
}

export interface ClimateLinks {
  readonly contactIds: readonly number[]
  readonly minutes: number
}

export interface WatcherDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly listClimateIds: () => Promise<readonly number[]>
  readonly readLinks: (climateId: number) => Promise<ClimateLinks>
  /** The confirmed slice of a cap; null when the device has none. */
  readonly readSlice: (
    deviceId: number,
    capName: string,
  ) => Promise<Readonly<Record<string, unknown>> | null>
  readonly loadHold: (climateId: number) => Promise<HoldState | null>
  readonly saveHold: (climateId: number, state: HoldState | null) => Promise<void>
  readonly emit: (event: ClimateWindowOpenEvent) => void
}

export function modeOfSlice(slice: Readonly<Record<string, unknown>> | null): string | null {
  const mode = slice?.[MODE_FIELD]
  return typeof mode === 'string' ? mode : null
}

export function openOfSlice(slice: Readonly<Record<string, unknown>> | null): boolean | null {
  const open = slice?.[CONTACT_OPEN_FIELD]
  return typeof open === 'boolean' ? open : null
}

export class ClimateWindowWatcher {
  private readonly core = new ClimateWindowWatch()
  private readonly links = new Map<number, ClimateLinks>()
  private readonly modes = new Map<number, string | null>()
  private readonly contacts = new Map<number, boolean | null>()
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>()
  private readonly persisted = new Map<number, string>()

  constructor(private readonly deps: WatcherDeps) {}

  /** Re-reads climates, their links and the state of everything they watch. */
  async refresh(): Promise<void> {
    let ids: readonly number[]
    try {
      ids = await this.deps.listClimateIds()
    } catch (err) {
      this.deps.logger.warn('climate window: cannot list climates, keeping the last known set', {
        meta: { error: errMsg(err) },
      })
      return
    }
    for (const gone of [...this.links.keys()].filter((id) => !ids.includes(id))) this.forget(gone)
    for (const climateId of ids) await this.refreshOne(climateId)
  }

  private async refreshOne(climateId: number): Promise<void> {
    const tags = { deviceId: climateId }
    try {
      this.links.set(climateId, await this.deps.readLinks(climateId))
    } catch (err) {
      this.deps.logger.warn('climate window: cannot read the links, keeping the last known ones', {
        tags,
        meta: { error: errMsg(err) },
      })
      if (!this.links.has(climateId)) return
    }
    const links = this.links.get(climateId)
    if (links === undefined) return
    if (this.core.stateOf(climateId) === null) {
      const held = await this.deps.loadHold(climateId).catch((err: unknown) => {
        this.deps.logger.warn('climate window: cannot read the persisted hold, starting fresh', {
          tags,
          meta: { error: errMsg(err) },
        })
        return null
      })
      if (held !== null) this.core.restore(climateId, held)
    }
    this.modes.set(climateId, await this.readMode(climateId))
    for (const contactId of links.contactIds) {
      this.contacts.set(contactId, await this.readContact(contactId))
    }
    this.evaluate(climateId)
  }

  private async readMode(climateId: number): Promise<string | null> {
    try {
      return modeOfSlice(await this.deps.readSlice(climateId, CLIMATE_CAP))
    } catch (err) {
      this.deps.logger.warn('climate window: cannot read the mode, it counts as unknown', {
        tags: { deviceId: climateId },
        meta: { error: errMsg(err) },
      })
      return null
    }
  }

  private async readContact(contactId: number): Promise<boolean | null> {
    try {
      return openOfSlice(await this.deps.readSlice(contactId, CONTACT_CAP))
    } catch (err) {
      this.deps.logger.warn('climate window: cannot read a linked contact, it counts as unknown', {
        tags: { deviceId: contactId },
        meta: { error: errMsg(err) },
      })
      return null
    }
  }

  /** A `device.state-changed` slice (the confirmed one). */
  onState(deviceId: number, capName: string, slice: Readonly<Record<string, unknown>>): void {
    if (capName === CLIMATE_CAP && this.links.has(deviceId)) {
      this.modes.set(deviceId, modeOfSlice(slice))
      this.evaluate(deviceId)
      return
    }
    if (capName !== CONTACT_CAP) return
    for (const [climateId, links] of this.links) {
      if (!links.contactIds.includes(deviceId)) continue
      this.contacts.set(deviceId, openOfSlice(slice))
      this.evaluate(climateId)
    }
  }

  stop(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private forget(climateId: number): void {
    this.links.delete(climateId)
    this.modes.delete(climateId)
    this.clearTimer(climateId)
    this.core.clear(climateId)
    this.persist(climateId)
  }

  private clearTimer(climateId: number): void {
    const timer = this.timers.get(climateId)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(climateId)
  }

  private evaluate(climateId: number): void {
    const links = this.links.get(climateId)
    if (links === undefined) return
    const now = this.deps.now()
    const contacts = new Map(links.contactIds.map((id) => [id, this.contacts.get(id) ?? null]))
    const out = this.core.observe({
      climateId,
      mode: this.modes.get(climateId) ?? null,
      contacts,
      now,
      minutes: links.minutes,
    })
    this.persist(climateId)
    this.clearTimer(climateId)
    if (out.kind === 'idle') return
    if (out.kind === 'fire') {
      this.emitFire(climateId, out.openContactIds, out.since, links.minutes)
      return
    }
    if (this.core.stateOf(climateId)?.fired === true) return
    const wait = Math.max(0, out.since + links.minutes * 60_000 - now)
    const timer = setTimeout(() => this.evaluate(climateId), wait)
    timer.unref?.()
    this.timers.set(climateId, timer)
  }

  private emitFire(
    climateId: number,
    openContactIds: readonly number[],
    since: number,
    minutes: number,
  ): void {
    this.deps.logger.info('climate window: open while running, raising the alert', {
      tags: { deviceId: climateId },
      meta: { openContactIds, minutes },
    })
    this.deps.emit({
      deviceId: climateId,
      openContactIds,
      openSinceMs: since,
      minutes,
    })
  }

  /** Writes the hold only when it changed; a failed write is logged, the next change retries. */
  private persist(climateId: number): void {
    const state = this.core.stateOf(climateId)
    const key = state === null ? 'none' : `${state.since}:${state.fired}`
    if (this.persisted.get(climateId) === key) return
    this.persisted.set(climateId, key)
    void this.deps.saveHold(climateId, state).catch((err: unknown) => {
      this.persisted.delete(climateId)
      this.deps.logger.warn('climate window: cannot persist the hold; a restart would lose it', {
        tags: { deviceId: climateId },
        meta: { error: errMsg(err) },
      })
    })
  }
}
