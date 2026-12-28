/** What an automation reads from the hub: device state and the site. A failed read is an answer, never a throw. */
import { siteWithPhase } from '../../time/daylight-phase.js'
import { siteWithModes } from '../../time/site-modes.js'
import {
  nextOccurrence,
  siteFor,
  type TimeSite,
  type TimeSpec,
  validateTimeSpecForSite,
  type WeekdayKey,
  zoneOnlySite,
} from '../../time/time-spec.js'
import type { BecomesRead } from '../hold.js'
import { type AutomationHost, type AutomationLog, errorText } from './host.js'

export type SliceRead = { readonly ok: true; readonly slice: unknown } | { readonly ok: false }

export class HubReads {
  private readonly log: AutomationLog

  constructor(private readonly host: AutomationHost) {
    this.log = host.logger
  }

  /** What the device reported (`confirmed`), never a command still held (D1061). */
  fetchSlice(deviceId: number, cap: string): Promise<unknown> {
    return this.host.api.deviceState.getCapSlice.query({ deviceId, capName: cap, confirmed: true })
  }

  async capSlice(deviceId: number, cap: string): Promise<SliceRead> {
    try {
      return { ok: true, slice: await this.fetchSlice(deviceId, cap) }
    } catch (error: unknown) {
      this.log.debug('device state read failed — the leaf keeps what it knew', {
        tags: { deviceId },
        cap,
        error: errorText(error),
      })
      return { ok: false }
    }
  }

  /** One field of a cap slice. `ok: false` when the device, the cap or the field cannot be resolved. */
  async field(deviceId: number, cap: string, fieldPath: string): Promise<BecomesRead> {
    const read = await this.capSlice(deviceId, cap)
    if (!read.ok) return { ok: false }
    let cursor: unknown = read.slice
    for (const part of fieldPath.split('.')) {
      if (cursor === null || typeof cursor !== 'object') return { ok: false }
      cursor = Reflect.get(cursor, part)
    }
    return cursor === undefined ? { ok: false } : { ok: true, value: cursor }
  }

  /** The site clock now, or null when it could not be read (logged): the caller keeps what it had. */
  async site(): Promise<TimeSite | null> {
    try {
      const reading = await this.host.api.system.getSiteLocation.query()
      return await this.withPhaseAndModes(siteFor(reading) ?? zoneOnlySite(reading.timeZone))
    } catch (error: unknown) {
      this.log.warn('site clock not refreshed — keeping the previous one', {
        error: errorText(error),
      })
      return null
    }
  }

  /**
   * The next moment a schedule leaf fires, from the CURRENT site. A sun spec on a site with no
   * location is refused on the record and never guessed. null = nothing to arm.
   */
  async nextScheduleMoment(
    spec: TimeSpec,
    days: readonly WeekdayKey[] | undefined,
    leaf: string,
  ): Promise<number | null> {
    try {
      const reading = await this.host.api.system.getSiteLocation.query()
      const checked = validateTimeSpecForSite(spec, reading)
      if (!checked.ok) {
        this.log.warn(`schedule not armed: ${checked.message}`, { leaf, reason: checked.reason })
        return null
      }
      const site = await this.withPhaseAndModes(checked.site ?? zoneOnlySite(reading.timeZone))
      const next = nextOccurrence(
        spec,
        this.host.clock.now(),
        site,
        days === undefined ? {} : { days },
      )
      if (next === null) this.log.info('schedule has no further occurrence', { leaf })
      return next
    } catch (error: unknown) {
      this.log.warn('schedule not armed: could not read the site, retrying in a minute', {
        leaf,
        error: errorText(error),
      })
      return this.host.clock.now() + 60_000
    }
  }

  /** The daylight authority's phase and the site's modes, over a site; either one unread is logged and left out. */
  private async withPhaseAndModes(site: TimeSite): Promise<TimeSite> {
    const phase = await Promise.resolve()
      .then(() => this.host.api.daylightPhase.getPhase.query({}))
      .then((status) => status.phase)
      .catch((error: unknown) => {
        this.log.warn('daylight phase unreadable — the sun answers', { error: errorText(error) })
        return null
      })
    const modes = await Promise.resolve()
      .then(() => this.host.api.siteModes.getModes.query({}))
      .catch((error: unknown) => {
        this.log.warn('site modes unreadable — a window naming a season or holiday is unknown', {
          error: errorText(error),
        })
        return null
      })
    return siteWithModes(siteWithPhase(site, { phase }), modes)
  }
}
