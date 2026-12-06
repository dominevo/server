/**
 * The runtime around {@link ClimateWindowWatch}: which climates exist, what each
 * links, the mode and contact states it holds in memory, and the one timer per
 * hold that raises the event at the deadline.
 *
 * State comes from the bus (`device.state-changed`, the CONFIRMED slice) and is
 * kept in memory; a read happens when the links are refreshed, never on the
 * event path, and a read that fails leaves the value unknown or as it was
 * (D49). Nothing here actuates a device.
 *
 * "Running" is `mode !== 'off'`, on purpose: the operator means the climate is
 * switched on, even when its valve is idle at that moment.
 *
 * A restored `since` can be stale: if the contact closed and reopened while the hub was
 * down, the history is not available to know, and that is accepted.
 *
 * RESUME. A climate switched off while its open-window hold is active is put
 * on a ledger with the mode it was running in; when every linked contact is
 * known closed the watcher sets that mode back and drops the entry. This is an
 * observer: the off is the operator's (a plain `climate.off`), nothing here
 * switches a climate off. Any other mode change while an entry exists drops
 * it, and an off with no hold active never arms one.
 *
 * A value from the bus always wins over a polled read made before it; a polled
 * read that fails or answers nothing keeps the previous value. A hold whose
 * persisted state could not be loaded makes the climate "unknown": no event
 * until a load succeeds, so a restart can never fire twice.
 */
import { type HvacMode, type IScopedLogger, errMsg } from '@dominevo/types'
import { ResumeModeSchema, type ResumeEntry } from './resume-ledger.js'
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
  readonly loadResume: (climateId: number) => Promise<ResumeEntry | null>
  readonly saveResume: (climateId: number, entry: ResumeEntry | null) => Promise<void>
  /** Puts the climate back in `mode`; throws when the climate cannot be reached. */
  readonly setMode: (climateId: number, mode: HvacMode) => Promise<void>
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
  private poll: ReturnType<typeof setInterval> | null = null
  private readonly persisted = new Map<number, string>()
  /** When each value was last set from the bus (ms epoch). */
  private readonly modeBusAt = new Map<number, number>()
  private readonly contactBusAt = new Map<number, number>()
  /** Climates whose persisted hold could not be loaded: they stay silent. */
  private readonly holdUnknown = new Set<number>()
  private readonly loadFailedSaid = new Set<number>()
  /** The resume ledger in memory, the mode each climate last ran in, and what the store holds. */
  private readonly ledger = new Map<number, ResumeEntry>()
  private readonly activeModes = new Map<number, HvacMode>()
  private readonly ledgerPersisted = new Map<number, string>()
  private readonly ledgerLoaded = new Set<number>()
  private readonly resuming = new Set<number>()
  private readonly resumeFailedSaid = new Set<number>()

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
    // Every polled value is older than a bus value set after this moment.
    const startedAt = this.deps.now()
    const tags = { deviceId: climateId }
    // Silent from here until the persisted hold is read: a bus event in that gap
    // must not start a fresh hold that overwrites the stored one.
    const needsRestore = this.core.stateOf(climateId) === null || this.holdUnknown.has(climateId)
    if (needsRestore) this.holdUnknown.add(climateId)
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
    if (needsRestore) await this.restoreHold(climateId)
    const mode = await this.readMode(climateId)
    if (mode !== undefined && (this.modeBusAt.get(climateId) ?? -1) <= startedAt) {
      this.noteMode(climateId, mode)
    }
    for (const contactId of links.contactIds) {
      const open = await this.readContact(contactId)
      if (open !== undefined && (this.contactBusAt.get(contactId) ?? -1) <= startedAt) {
        this.contacts.set(contactId, open)
      }
    }
    this.evaluate(climateId)
  }

  /** Loads the persisted hold; a failed load leaves the climate unknown (silent) until one succeeds. */
  private async restoreHold(climateId: number): Promise<void> {
    try {
      const held = await this.deps.loadHold(climateId)
      if (!this.ledgerLoaded.has(climateId)) {
        const entry = await this.deps.loadResume(climateId)
        this.ledgerLoaded.add(climateId)
        this.ledgerPersisted.set(climateId, entry === null ? 'none' : entry.mode)
        if (entry !== null) this.ledger.set(climateId, entry)
      }
      this.holdUnknown.delete(climateId)
      this.loadFailedSaid.delete(climateId)
      // What is in the store is what a later "unchanged" write compares against.
      this.persisted.set(climateId, held === null ? 'none' : `${held.since}:${held.fired}`)
      if (held !== null) this.core.restore(climateId, held)
    } catch (err) {
      if (!this.loadFailedSaid.has(climateId)) {
        this.loadFailedSaid.add(climateId)
        this.deps.logger.warn(
          'climate window: cannot read the persisted hold, no alert until it can be read',
          { tags: { deviceId: climateId }, meta: { error: errMsg(err) } },
        )
      }
      this.holdUnknown.add(climateId)
    }
  }

  /** undefined: the read failed or answered nothing, keep what is known. */
  private async readMode(climateId: number): Promise<string | undefined> {
    try {
      return modeOfSlice(await this.deps.readSlice(climateId, CLIMATE_CAP)) ?? undefined
    } catch (err) {
      this.deps.logger.warn('climate window: cannot read the mode, keeping the last known one', {
        tags: { deviceId: climateId },
        meta: { error: errMsg(err) },
      })
      return undefined
    }
  }

  private async readContact(contactId: number): Promise<boolean | undefined> {
    try {
      return openOfSlice(await this.deps.readSlice(contactId, CONTACT_CAP)) ?? undefined
    } catch (err) {
      this.deps.logger.warn(
        'climate window: cannot read a linked contact, keeping the last known state',
        { tags: { deviceId: contactId }, meta: { error: errMsg(err) } },
      )
      return undefined
    }
  }

  /** A `device.state-changed` slice (the confirmed one). */
  onState(deviceId: number, capName: string, slice: Readonly<Record<string, unknown>>): void {
    if (capName === CLIMATE_CAP && this.links.has(deviceId)) {
      this.noteMode(deviceId, modeOfSlice(slice))
      this.modeBusAt.set(deviceId, this.deps.now())
      this.evaluate(deviceId)
      return
    }
    if (capName !== CONTACT_CAP) return
    for (const [climateId, links] of this.links) {
      if (!links.contactIds.includes(deviceId)) continue
      this.contacts.set(deviceId, openOfSlice(slice))
      this.contactBusAt.set(deviceId, this.deps.now())
      this.evaluate(climateId)
    }
  }

  /**
   * The one place a climate's mode is recorded. It sees the change before the
   * hold is re-evaluated, so it can tell an off made while the hold was active
   * (arm, once the alert fired) from any other, and a manual change away from off (drop).
   */
  private noteMode(climateId: number, mode: string | null): void {
    const before = this.modes.get(climateId) ?? null
    this.modes.set(climateId, mode)
    const active = ResumeModeSchema.safeParse(mode)
    if (active.success) {
      this.activeModes.set(climateId, active.data)
      // The echo of our own resume is not a manual change; the resume deletes the entry itself.
      if (this.resuming.has(climateId) && this.ledger.get(climateId)?.mode === active.data) return
      if (this.ledger.delete(climateId)) this.persistLedger(climateId)
      return
    }
    if (mode !== 'off' || before === null || before === 'off' || this.holdUnknown.has(climateId)) {
      return
    }
    // Only an off that answers the alert: the hold must have fired.
    if (this.core.stateOf(climateId)?.fired !== true || this.ledger.has(climateId)) return
    const resumeMode = this.activeModes.get(climateId)
    if (resumeMode === undefined) {
      this.deps.logger.info(
        'climate window: switched off during an alert but its previous mode is unknown, not arming a resume',
        {
          tags: { deviceId: climateId },
        },
      )
      return
    }
    this.ledger.set(climateId, { mode: resumeMode })
    this.persistLedger(climateId)
  }

  /** Re-reads everything every `intervalMs`; the caller stops it with `stop()`. */
  startPolling(intervalMs: number, onError: (err: unknown) => void): void {
    this.poll = setInterval(() => {
      void this.refresh().catch(onError)
    }, intervalMs)
    this.poll.unref?.()
  }

  stop(): void {
    if (this.poll !== null) clearInterval(this.poll)
    this.poll = null
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  /**
   * A climate missing from a list read: stop timing it and nothing else. No
   * store write (the tombstone path clears the store, D865) and the in-memory
   * hold stays, so one short read does not lose or restart it.
   */
  private forget(climateId: number): void {
    const links = this.links.get(climateId)
    this.links.delete(climateId)
    this.modes.delete(climateId)
    this.persisted.delete(climateId)
    this.modeBusAt.delete(climateId)
    for (const id of links?.contactIds ?? []) this.contactBusAt.delete(id)
    this.clearTimer(climateId)
  }

  private clearTimer(climateId: number): void {
    const timer = this.timers.get(climateId)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(climateId)
  }

  private evaluate(climateId: number): void {
    const links = this.links.get(climateId)
    if (links === undefined || this.holdUnknown.has(climateId)) return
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
    this.persistLedger(climateId)
    this.maybeResume(climateId, links.contactIds)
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

  /** Every linked contact known closed and the climate known off: put the mode back. */
  private maybeResume(climateId: number, contactIds: readonly number[]): void {
    const entry = this.ledger.get(climateId)
    if (entry === undefined || this.resuming.has(climateId)) return
    if (contactIds.length === 0) {
      // Nothing left to wait for: an entry that can never resume is dropped.
      this.ledger.delete(climateId)
      this.persistLedger(climateId)
      this.deps.logger.info('climate window: no linked contacts any more, resume entry dropped', {
        tags: { deviceId: climateId },
        meta: { mode: entry.mode },
      })
      return
    }
    if (this.modes.get(climateId) !== 'off') return
    if (!contactIds.every((id) => this.contacts.get(id) === false)) return
    this.resuming.add(climateId)
    void this.resume(climateId, entry)
  }

  private async resume(climateId: number, entry: ResumeEntry): Promise<void> {
    try {
      await this.deps.setMode(climateId, entry.mode)
      this.resumeFailedSaid.delete(climateId)
      this.ledger.delete(climateId)
      this.persistLedger(climateId)
      this.deps.logger.info('climate window: windows closed, mode resumed', {
        tags: { deviceId: climateId },
        meta: { mode: entry.mode },
      })
    } catch (err) {
      if (!this.resumeFailedSaid.has(climateId)) {
        this.resumeFailedSaid.add(climateId)
        this.deps.logger.warn(
          'climate window: cannot resume the mode, will retry on the next refresh',
          {
            tags: { deviceId: climateId },
            meta: { mode: entry.mode, error: errMsg(err) },
          },
        )
      }
    } finally {
      this.resuming.delete(climateId)
    }
  }

  /** Writes the ledger entry only when it changed; a failed write is logged, the next change retries. */
  private persistLedger(climateId: number): void {
    const entry = this.ledger.get(climateId) ?? null
    const key = entry === null ? 'none' : entry.mode
    if (this.ledgerPersisted.get(climateId) === key) return
    this.ledgerPersisted.set(climateId, key)
    void this.deps.saveResume(climateId, entry).catch((err: unknown) => {
      this.ledgerPersisted.delete(climateId)
      this.deps.logger.warn(
        'climate window: cannot persist the resume entry; a restart would lose it',
        {
          tags: { deviceId: climateId },
          meta: { error: errMsg(err) },
        },
      )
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
