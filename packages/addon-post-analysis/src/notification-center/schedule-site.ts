/**
 * The site a rule schedule reads its sun times from.
 *
 * A schedule window may name `sunset` / `sunrise` (`NcScheduleWindow.between`);
 * placing one needs the site location, which lives behind `system.getSiteLocation`.
 * That read is async and the rule evaluation is a hot synchronous path, so the
 * answer is held here and refreshed OFF the event path (boot, rule-reload tick).
 *
 * `start()` waits a short bound (a few seconds) for the first answer; UNTIL that first answer
 * lands, every sun window reads its clock fallback minutes.
 *
 * A failed read changes nothing (D49): the last good site stays, and a centre
 * that never read one has none, so every sun window reads its clock minutes.
 */
import type { IScopedLogger, SiteModesReading, SiteReading, TimeSite } from '@dominevo/types'
import { errMsg, siteFor, siteWithModes, zoneOnlySite } from '@dominevo/types'

export class ScheduleSiteCache {
  private site: TimeSite | undefined
  /** The zone of the last site read: a schedule that names a season or holiday needs it without a location. */
  private zone: string | undefined
  private modes: SiteModesReading | undefined
  private lastModesError: string | null = null

  constructor(
    private readonly read: (() => Promise<SiteReading>) | undefined,
    private readonly logger: IScopedLogger,
    /** The season and holiday (planning#1137), read beside the site; absent means no reader. */
    private readonly readModes?: () => Promise<SiteModesReading>,
  ) {}

  /**
   * The cached site carrying the site modes, or undefined (unread, no location set and no modes, or
   * no reader). A site WITHOUT a location but WITH modes is zone-only: its sun windows read their
   * clock minutes, exactly as with no site.
   */
  current(): TimeSite | undefined {
    const base =
      this.site ??
      (this.zone !== undefined && this.modes !== undefined ? zoneOnlySite(this.zone) : undefined)
    if (base === undefined) return undefined
    return siteWithModes(base, this.modes === undefined ? null : { modes: this.modes })
  }

  /** The hub's time zone, once the site was read; `undefined` before. */
  timeZone(): string | undefined {
    return this.zone
  }

  /**
   * Re-read the site, waiting at most `ms` for the answer. The read keeps running past the bound
   * and still lands in the cache; this only stops `start()` waiting on a slow one.
   */
  async refreshWithin(ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms)
    })
    try {
      await Promise.race([this.refresh(), bound])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /** Re-read the site. Never throws; a failure keeps what was there. */
  async refresh(): Promise<void> {
    await Promise.all([this.refreshSite(), this.refreshModes()])
  }

  private async refreshSite(): Promise<void> {
    if (this.read === undefined) return
    try {
      const reading = await this.read()
      this.site = siteFor(reading) ?? undefined
      this.zone = reading.timeZone
    } catch (err: unknown) {
      this.logger.warn('site location read failed; sun-relative schedules keep the last site', {
        meta: { error: String(err) },
      })
    }
  }

  /** A failed read keeps the last modes (D49); a never-read one leaves a schedule naming a mode inactive, logged. */
  private async refreshModes(): Promise<void> {
    if (this.readModes === undefined) return
    try {
      this.modes = await this.readModes()
      this.lastModesError = null
    } catch (err: unknown) {
      const message = errMsg(err)
      if (message === this.lastModesError) return
      this.lastModesError = message
      this.logger.warn(
        this.modes === undefined
          ? 'site modes unreadable; a schedule naming a season or holiday is inactive'
          : 'site modes read failed; schedules keep the last season and holiday',
        { meta: { error: message } },
      )
    }
  }
}
