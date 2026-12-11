/**
 * The pure half of the season / holiday card: the local draft the operator edits and its
 * conversion to and from the `site-modes` settings. Nothing here judges the season or the holiday:
 * the values and what decided them come from `siteModes.getModes`.
 */
import {
  type HolidayRange,
  type Season,
  type SiteModesSettings,
  SiteModesSettingsSchema,
} from '@dominevo/types'

export type ModeSourceChoice = 'manual' | 'schedule'

export interface SiteModesDraft {
  readonly seasonSource: ModeSourceChoice
  readonly seasonManual: Season
  /** `MM-DD` the summer / winter schedule starts on. */
  readonly summerStarts: string
  readonly winterStarts: string
  readonly holidaySource: ModeSourceChoice
  readonly holidayManual: boolean
  readonly ranges: readonly HolidayRange[]
}

/** What a schedule starts from the first time the operator picks it. */
export const DEFAULT_SUMMER_STARTS = '04-01'
export const DEFAULT_WINTER_STARTS = '10-01'

export function draftOfSettings(settings: SiteModesSettings): SiteModesDraft {
  const season = settings.season
  const holiday = settings.holiday
  return {
    seasonSource: season.source,
    seasonManual: season.source === 'manual' ? season.value : (season.override?.value ?? 'summer'),
    summerStarts: season.source === 'schedule' ? season.summerStarts : DEFAULT_SUMMER_STARTS,
    winterStarts: season.source === 'schedule' ? season.winterStarts : DEFAULT_WINTER_STARTS,
    holidaySource: holiday.source,
    holidayManual: holiday.source === 'manual' ? holiday.value : (holiday.override?.value ?? false),
    ranges: holiday.source === 'schedule' ? holiday.ranges : [],
  }
}

/**
 * The settings to save. A schedule that stays a schedule keeps the override it has (the server
 * stamps it; a save of the dates must not clear it); a source switch drops it.
 */
export function settingsOfDraft(
  draft: SiteModesDraft,
  saved: SiteModesSettings,
): SiteModesSettings {
  const keptSeason = saved.season.source === 'schedule' ? saved.season.override : undefined
  const keptHoliday = saved.holiday.source === 'schedule' ? saved.holiday.override : undefined
  return {
    season:
      draft.seasonSource === 'manual'
        ? { source: 'manual', value: draft.seasonManual }
        : {
            source: 'schedule',
            summerStarts: draft.summerStarts,
            winterStarts: draft.winterStarts,
            ...(keptSeason === undefined ? {} : { override: keptSeason }),
          },
    holiday:
      draft.holidaySource === 'manual'
        ? { source: 'manual', value: draft.holidayManual }
        : {
            source: 'schedule',
            ranges: draft.ranges.map((r) => ({ from: r.from, to: r.to })),
            ...(keptHoliday === undefined ? {} : { override: keptHoliday }),
          },
  }
}

/** Why the draft cannot be saved yet (the schema's own first refusal), or undefined. */
export function draftProblem(draft: SiteModesDraft, saved: SiteModesSettings): string | undefined {
  const parsed = SiteModesSettingsSchema.safeParse(settingsOfDraft(draft, saved))
  if (parsed.success) return undefined
  const issue = parsed.error.issues[0]
  return issue === undefined ? 'invalid' : issue.message
}

/** How many of the fields the operator can edit differ from what is saved. */
export function pendingChanges(saved: SiteModesSettings, draft: SiteModesDraft): number {
  const base = draftOfSettings(saved)
  const seasonChanged =
    base.seasonSource !== draft.seasonSource ||
    (draft.seasonSource === 'manual'
      ? base.seasonManual !== draft.seasonManual
      : base.summerStarts !== draft.summerStarts || base.winterStarts !== draft.winterStarts)
  const holidayChanged =
    base.holidaySource !== draft.holidaySource ||
    (draft.holidaySource === 'manual'
      ? base.holidayManual !== draft.holidayManual
      : JSON.stringify(base.ranges) !== JSON.stringify(draft.ranges))
  return (seasonChanged ? 1 : 0) + (holidayChanged ? 1 : 0)
}
