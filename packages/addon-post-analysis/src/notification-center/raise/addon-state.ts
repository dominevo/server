/**
 * What the hub says about the addon behind a raised notification (planning#1504): its display
 * name, and whether it was removed since.
 *
 * The roster is the only source, and what is read from it is who is INSTALLED and under which
 * name: no enabled state is read, so only a removal is seen here. An addon is called gone only on a DEFINITE answer:
 * it was listed when it raised, a fresh read answered without it, and a later fresh read, at least
 * {@link RAISE_SOURCE_GONE_CONFIRM_MS} after the first, still answers without it. Two reads taken
 * together would confirm nothing: a rescan of the addons on disk that runs while a package is
 * being replaced can miss it (an ordinary update restarts the addon and keeps it listed). A roster
 * that cannot be read, that is empty, or an addon that never appeared on it (the roster does not
 * promise to list every caller) says nothing, and the notification is sent (D49). So is the one
 * that comes due while the absence is not yet confirmed.
 *
 * The roster is not only asked when a row is attempted: while raised rows wait, the centre's drain
 * tick calls {@link NcRaiseAddonState.watch} for their addons, at most once per
 * {@link RAISE_ROSTER_WATCH_MS}. A removal is therefore noted and confirmed within about two
 * minutes, whenever the row is due, and a row due later finds it confirmed at its first attempt.
 */
import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'

/** One addon as the hub's roster lists it. */
export interface NcAddonRosterEntry {
  readonly id: string
  readonly name: string
  /** Its manifest names `notification-audience`: it must be asked who may see a subject. */
  readonly asksAudience?: boolean
}

/** The source of a raise as it is frozen on the row. */
export interface NcRaiseSource {
  /** The roster's name, or the addon id when the roster does not name it. */
  readonly name: string
  /** Whether the roster listed the addon; `null` when the roster could not be read. */
  readonly listed: boolean | null
  /** See {@link NcAddonRosterEntry.asksAudience}. Absent when it does not, or was not read. */
  readonly asksAudience?: true
}

export interface NcRaiseAddonStateDeps {
  readonly logger: IScopedLogger
  readonly listAddons: () => Promise<readonly NcAddonRosterEntry[]>
  readonly now?: () => number
}

/** How long one roster answer serves the name lookup of a raise. */
export const RAISE_ROSTER_TTL_MS = 60_000
/** How long one roster answer serves the "was it removed" question: a drain asks it per row. */
export const RAISE_ROSTER_FRESH_MS = 5_000
/**
 * How long one roster read is waited for. Well under the bound of the audience question it is part
 * of (`NOTIFICATION_AUDIENCE_TIMEOUT_MS`), so the last answer still serves when the read hangs.
 */
export const RAISE_ROSTER_WAIT_MS = 1_500
/** How long an addon must stay off the roster before its waiting rows are ended. */
export const RAISE_SOURCE_GONE_CONFIRM_MS = 60_000
/**
 * How often the roster is watched while raised rows wait. A little over the confirmation wait, so
 * the watch after the one that noted an absence always confirms it.
 */
export const RAISE_ROSTER_WATCH_MS = RAISE_SOURCE_GONE_CONFIRM_MS + RAISE_ROSTER_FRESH_MS

interface RosterRead {
  readonly at: number
  readonly byId: ReadonlyMap<string, string>
  readonly askingAudience: ReadonlySet<string>
}

export class NcRaiseAddonState {
  private readonly now: () => number
  private cached: RosterRead | null = null
  /** When a read last outlived its wait: the next one is not tried at once, or each row would wait. */
  private hungAt: number | null = null
  /** The roster read in progress: every caller that needs one meanwhile shares it. */
  private reading: Promise<RosterRead | null> | null = null
  /** When each addon was first read as absent; cleared when a read lists it again. */
  private readonly absentSince = new Map<string, number>()
  /** When the roster was last watched, whatever that read answered. */
  private watchedAt: number | null = null

  constructor(private readonly deps: NcRaiseAddonStateDeps) {
    this.now = deps.now ?? Date.now
  }

  /** The name and the listed state to freeze on a new row. Never throws. */
  async describe(addonId: string): Promise<NcRaiseSource> {
    const roster = await this.read(RAISE_ROSTER_TTL_MS)
    if (roster === null) {
      return {
        name: addonId,
        listed: null,
        ...(this.knownToAsk(addonId) ? { asksAudience: true as const } : {}),
      }
    }
    const name = roster.byId.get(addonId)
    if (name === undefined) return { name: addonId, listed: false }
    return {
      name,
      listed: true,
      ...(roster.askingAudience.has(addonId) ? { asksAudience: true as const } : {}),
    }
  }

  /**
   * Whether this addon must be asked who may see its subjects. Read from what is INSTALLED, never
   * from what runs: an addon that is restarting still says yes. A roster that does not answer
   * leaves the last one that did; `null` = none ever did.
   */
  async asksAudience(addonId: string): Promise<boolean | null> {
    const roster = (await this.read(RAISE_ROSTER_FRESH_MS)) ?? this.cached
    return roster === null ? null : roster.askingAudience.has(addonId)
  }

  /** Read the roster ahead of the first question. Never throws, waits a bounded time. */
  async warm(): Promise<void> {
    await this.read(RAISE_ROSTER_TTL_MS)
  }

  /** The last roster's word, without waiting; an old one is refreshed for the next question. */
  knownToAsk(addonId: string): boolean {
    void this.read(RAISE_ROSTER_TTL_MS)
    return this.cached?.askingAudience.has(addonId) === true
  }

  /**
   * Was this addon removed since it raised? `wasListed` is what {@link describe} froze on the row.
   * Only "listed then, absent from a fresh answer, and still absent from one taken at least
   * {@link RAISE_SOURCE_GONE_CONFIRM_MS} later" is yes.
   */
  async isGone(addonId: string, wasListed: boolean | undefined): Promise<boolean> {
    if (wasListed !== true) return false
    const roster = await this.read(RAISE_ROSTER_FRESH_MS)
    // An unread roster neither confirms the absence nor clears it.
    return roster !== null && this.judge(addonId, roster)
  }

  /**
   * Look at the roster for the addons whose raised rows are waiting, ahead of their due time.
   * At most one read per {@link RAISE_ROSTER_WATCH_MS}, none for nobody; a read that fails
   * changes nothing. Never throws.
   */
  async watch(addonIds: readonly string[]): Promise<void> {
    if (addonIds.length === 0) return
    const now = this.now()
    if (this.watchedAt !== null && now - this.watchedAt < RAISE_ROSTER_WATCH_MS) return
    this.watchedAt = now
    const roster = await this.read(RAISE_ROSTER_FRESH_MS)
    if (roster === null) return
    for (const addonId of new Set(addonIds)) this.judge(addonId, roster)
  }

  /** Note what one roster answer says about one addon; `true` = its removal is confirmed. */
  private judge(addonId: string, roster: RosterRead): boolean {
    if (roster.byId.has(addonId)) return false
    const since = this.absentSince.get(addonId)
    if (since === undefined) {
      this.absentSince.set(addonId, roster.at)
      this.deps.logger.info(
        'the addon behind a raised row is off the roster: its rows end if it stays off',
        { meta: { addonId, confirmAfterMs: RAISE_SOURCE_GONE_CONFIRM_MS } },
      )
      return false
    }
    return roster.at - since >= RAISE_SOURCE_GONE_CONFIRM_MS
  }

  /** One roster answer no older than `maxAgeMs`; `null` when it could not be read or listed nothing. */
  private async read(maxAgeMs: number): Promise<RosterRead | null> {
    if (this.cached !== null && this.now() - this.cached.at < maxAgeMs) return this.cached
    if (this.reading !== null) return this.reading
    if (this.hungAt !== null && this.now() - this.hungAt < RAISE_ROSTER_FRESH_MS) return null
    const reading = this.readInTime().finally(() => {
      this.reading = null
    })
    this.reading = reading
    return reading
  }

  /** `null` for a read that hangs; a late answer still becomes the cached one. */
  private readInTime(): Promise<RosterRead | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.hungAt = this.now()
        this.deps.logger.warn('the addon roster did not answer in time: the last one serves', {
          meta: { waitedMs: RAISE_ROSTER_WAIT_MS, everRead: this.cached !== null },
        })
        resolve(null)
      }, RAISE_ROSTER_WAIT_MS)
      void this.readOnce().then((read) => {
        clearTimeout(timer)
        if (read !== null) this.hungAt = null
        resolve(read)
      })
    })
  }

  private async readOnce(): Promise<RosterRead | null> {
    try {
      const entries = await this.deps.listAddons()
      // An empty roster is a hub that has not answered yet, never "every addon was removed".
      if (entries.length === 0) return null
      const read: RosterRead = {
        at: this.now(),
        byId: new Map(entries.map((entry) => [entry.id, entry.name])),
        askingAudience: new Set(
          entries.filter((entry) => entry.asksAudience === true).map((entry) => entry.id),
        ),
      }
      // An addon that is listed again was not removed, whoever this read was made for.
      for (const addonId of [...this.absentSince.keys()]) {
        if (read.byId.has(addonId)) this.absentSince.delete(addonId)
      }
      this.cached = read
      return read
    } catch (err) {
      this.deps.logger.warn('the addon roster could not be read: a raised row keeps its source', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }
}
