/**
 * The SITE MODES authority (planning#1137): one answer to "which season is it" and
 * "is it a holiday", for the whole cluster. Provider of the `site-modes` cap.
 *
 * Each mode is manual or scheduled, with an optional manual override over a
 * schedule that holds until the next schedule boundary (the pure rules are
 * `resolveSiteModes` in `@dominevo/types`). The override is judged by DATE, so
 * nothing has to expire it: a missed re-check cannot leave it stuck.
 *
 * Nothing here is trusted to be delivered. A change of VALUE is announced through
 * `onChange` (the addon turns it into an event and re-judges its own consumers),
 * but every consumer that must be right reads `getModes`, which judges NOW (D8,
 * D49). The bounded re-check is `recheck()`, driven by a timer the addon owns and
 * armed at the delay it returns (the next date boundary), so a season or holiday
 * flip at midnight is not left to the poll.
 *
 * @durable class=config owner=core-blocks
 *   write="the operator sets the sources and overrides (setSettings, setOverride)"
 *   retention="one row, replaced by the operator; absent means manual summer, no holiday"
 */
import {
  DEFAULT_SITE_MODES_SETTINGS,
  type IScopedLogger,
  type ISiteModesProvider,
  type RecordKindHandle,
  SITE_MODES_RECHECK_MS,
  type SiteModesReading,
  type SiteModesSettings,
  SiteModesSettingsSchema,
  type SiteModesStatus,
  type SiteReading,
  errMsg,
  hostTimeZone,
  resolveSiteModes,
  sameSiteModes,
} from '@dominevo/types'
import type { SiteModesSettingsRowBody } from '../record-kinds.js'

/** The one settings row. */
export const SITE_MODES_SETTINGS_ROW_ID = 'settings'

export interface SiteModesHost {
  readSite(): Promise<SiteReading>
}

export interface SiteModesServiceDeps {
  readonly settings: RecordKindHandle<SiteModesSettingsRowBody>
  readonly host: SiteModesHost
  /** A mode VALUE changed. Telemetry: the caller must not depend on delivery. */
  readonly onChange: (reading: SiteModesReading) => void
  readonly logger: IScopedLogger
  readonly now?: () => number
}

/** A day boundary is acted on this long after it, so the new local day has certainly begun. */
const BOUNDARY_SLACK_MS = 1_000

export class SiteModesService implements ISiteModesProvider {
  private readonly deps: SiteModesServiceDeps
  private readonly now: () => number
  private settings: SiteModesSettings | null = null
  private lastReported: SiteModesReading | null = null
  /** The zone of the last site read; a failed read keeps it (D49). */
  private lastZone: string | null = null
  private lastSiteError: string | null = null
  private chain: Promise<unknown> = Promise.resolve()

  constructor(deps: SiteModesServiceDeps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
  }

  // ── the cap ──────────────────────────────────────────────────────────────

  getModes: ISiteModesProvider['getModes'] = async () => this.judge()

  getSettings: ISiteModesProvider['getSettings'] = async () => this.loadSettings()

  setSettings: ISiteModesProvider['setSettings'] = async (input) => {
    const settings = SiteModesSettingsSchema.parse(input)
    return this.serial(async () => {
      await this.ensureBaseline()
      await this.store(settings)
      this.deps.logger.info('site modes set', {
        meta: { season: settings.season.source, holiday: settings.holiday.source },
      })
      return this.evaluate()
    })
  }

  setOverride: ISiteModesProvider['setOverride'] = async (input) =>
    this.serial(async () => {
      await this.ensureBaseline()
      const current = await this.loadSettings()
      const since = this.now()
      let next: SiteModesSettings
      if (input.mode === 'season') {
        const season = current.season
        if (season.source !== 'schedule') {
          throw new Error('the season is set by hand: change its value instead of overriding it')
        }
        const { override: _dropped, ...rest } = season
        next = {
          ...current,
          season:
            input.value === null ? rest : { ...rest, override: { value: input.value, since } },
        }
      } else {
        const holiday = current.holiday
        if (holiday.source !== 'schedule') {
          throw new Error(
            'the holiday flag is set by hand: change its value instead of overriding it',
          )
        }
        const { override: _dropped, ...rest } = holiday
        next = {
          ...current,
          holiday:
            input.value === null ? rest : { ...rest, override: { value: input.value, since } },
        }
      }
      await this.store(next)
      this.deps.logger.info('site mode override', {
        meta: { mode: input.mode, value: input.value },
      })
      return this.evaluate()
    })

  // ── driven by the addon ──────────────────────────────────────────────────

  /**
   * The bounded regular re-check: judge again (a change is announced by `onChange`). Returns how
   * long until the next one is due: the next date boundary when it is sooner than the poll.
   */
  async recheck(): Promise<number> {
    try {
      const status = await this.judge()
      const next = status.modes.nextChangeAtMs
      if (next === null) return SITE_MODES_RECHECK_MS
      return Math.max(
        BOUNDARY_SLACK_MS,
        Math.min(SITE_MODES_RECHECK_MS, next - this.now() + BOUNDARY_SLACK_MS),
      )
    } catch (err: unknown) {
      this.deps.logger.warn('site modes re-check failed', { meta: { error: errMsg(err) } })
      return SITE_MODES_RECHECK_MS
    }
  }

  /** The stored row, for a spec that proves persistence. */
  async readStoredSettings(): Promise<SiteModesSettings | null> {
    const row = await this.deps.settings.get(SITE_MODES_SETTINGS_ROW_ID)
    return row === null ? null : row.data
  }

  // ── judging ──────────────────────────────────────────────────────────────

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async store(settings: SiteModesSettings): Promise<void> {
    await this.deps.settings.put({ id: SITE_MODES_SETTINGS_ROW_ID, data: settings })
    this.settings = settings
  }

  private async loadSettings(): Promise<SiteModesSettings> {
    if (this.settings !== null) return this.settings
    const stored = await this.readStoredSettings()
    this.settings = stored ?? DEFAULT_SITE_MODES_SETTINGS
    return this.settings
  }

  /** The first judgement is only a baseline: make it before a change so the change is announced. */
  private async ensureBaseline(): Promise<void> {
    if (this.lastReported === null) await this.evaluate()
  }

  private judge(): Promise<SiteModesStatus> {
    return this.serial(() => this.evaluate())
  }

  private async zone(): Promise<string> {
    try {
      this.lastZone = (await this.deps.host.readSite()).timeZone
      this.lastSiteError = null
    } catch (err: unknown) {
      const message = errMsg(err)
      if (message !== this.lastSiteError) {
        this.deps.logger.warn(
          'site modes: the site zone could not be read — keeping the last one',
          {
            meta: { error: message, zone: this.lastZone ?? hostTimeZone() },
          },
        )
      }
      this.lastSiteError = message
    }
    return this.lastZone ?? hostTimeZone()
  }

  private async evaluate(): Promise<SiteModesStatus> {
    const settings = await this.loadSettings()
    const status = resolveSiteModes(settings, this.now(), await this.zone())
    this.report(status.modes)
    return status
  }

  /** Announce a change of the VALUES; the very first judgement is only a baseline. */
  private report(modes: SiteModesReading): void {
    const previous = this.lastReported
    this.lastReported = modes
    if (previous === null || sameSiteModes(previous, modes)) return
    this.deps.logger.info('site modes changed', {
      meta: { season: modes.season, holiday: modes.holiday },
    })
    this.deps.onChange(modes)
  }
}
