/**
 * Season and holiday — the one `site-modes` authority, beside the daylight phase on the hub-wide
 * Settings page (planning#1137). Hand-written for the same reason as the daylight card: it shows
 * STATE (the value in force, what decided it, whether an override holds) next to the settings.
 * The values are read from `getModes`, never judged here; a query that did not answer is shown as
 * unreadable or loading, never as a season or a holiday (D315).
 *
 * The configuration saves through the page's Save / Discard. Holding a value over a schedule, and
 * releasing it, are one-shot actions on the live authority.
 */
import {
  Badge,
  Button,
  DataTable,
  type DataColumn,
  FormSaveBar,
  Input,
  SectionCard,
  SettingRow,
  Select,
  useSiteModesGetModes,
  useSiteModesSetOverride,
  useSiteModesSetSettings,
} from '@dominevo/ui-library'
import type { HolidayRange, ModeSource, Season, SiteModesSettings } from '@dominevo/types'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageSaveSection } from './page-save'
import {
  type ModeSourceChoice,
  type SiteModesDraft,
  draftOfSettings,
  draftProblem,
  pendingChanges,
  settingsOfDraft,
} from './site-modes-draft'

const SITE_MODES_KEY = [['siteModes']]
const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0'))
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

function MonthDayField({
  value,
  label,
  onChange,
}: {
  readonly value: string
  readonly label: string
  readonly onChange: (next: string) => void
}) {
  const { i18n } = useTranslation()
  const [month = '01', day = '01'] = value.split('-')
  const monthName = (m: string): string =>
    new Date(2001, Number(m) - 1, 1).toLocaleString(i18n.language, {
      month: 'long',
    })
  return (
    <span className="flex items-center gap-2">
      <Select
        wrapperClassName="relative w-36"
        aria-label={`${label} (month)`}
        value={month}
        options={MONTHS.map((m) => ({ value: m, label: monthName(m) }))}
        onChange={(e) => onChange(`${e.target.value}-${day}`)}
      />
      <Select
        wrapperClassName="relative w-20"
        aria-label={`${label} (day)`}
        value={day}
        options={DAYS.map((d) => ({ value: d, label: String(Number(d)) }))}
        onChange={(e) => onChange(`${month}-${e.target.value}`)}
      />
    </span>
  )
}

export function SiteModesCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const status = useSiteModesGetModes({})
  const setSettings = useSiteModesSetSettings()
  const setOverride = useSiteModesSetOverride()
  const [draft, setDraft] = useState<SiteModesDraft | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const saved: SiteModesSettings | null = status.data?.configured ?? null
  // Re-seed only when the saved VALUE changes: a refetch with the same content must not wipe an edit.
  const savedKey = saved === null ? null : JSON.stringify(saved)
  useEffect(() => {
    setDraft(saved === null ? null : draftOfSettings(saved))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the value, not the identity
  }, [savedKey])

  const patch = (change: Partial<SiteModesDraft>): void =>
    setDraft((prev) => (prev === null ? prev : { ...prev, ...change }))

  const save = async (): Promise<void> => {
    if (draft === null || saved === null) return
    await setSettings.mutateAsync(settingsOfDraft(draft, saved))
    await queryClient.invalidateQueries({ queryKey: SITE_MODES_KEY })
  }
  const discard = (): void => {
    setFailure(null)
    setDraft(saved === null ? null : draftOfSettings(saved))
  }
  /** One-shot: hold a value over a schedule until its next boundary, or release it (null). */
  const hold = (
    input: { mode: 'season'; value: Season | null } | { mode: 'holiday'; value: boolean | null },
  ): void => {
    setFailure(null)
    setOverride
      .mutateAsync(input)
      .then(() => queryClient.invalidateQueries({ queryKey: SITE_MODES_KEY }))
      .catch((err: unknown) => setFailure(err instanceof Error ? err.message : String(err)))
  }

  const pendingCount = saved === null || draft === null ? 0 : pendingChanges(saved, draft)
  const problem = saved === null || draft === null ? undefined : draftProblem(draft, saved)
  const hosted = usePageSaveSection('site-modes', {
    label: t('settings.siteModes.title', 'Season and holiday'),
    pendingCount,
    problem,
    save,
    discard,
  })

  const sourceLabel = (source: ModeSource): string =>
    source === 'override'
      ? t('settings.siteModes.sourceOverride', 'Held by hand until the next change date')
      : source === 'schedule'
        ? t('settings.siteModes.sourceSchedule', 'From the schedule')
        : t('settings.siteModes.sourceManual', 'Set by hand')
  const sourceOptions = [
    { value: 'manual', label: t('settings.siteModes.manual', 'Set by hand') },
    {
      value: 'schedule',
      label: t('settings.siteModes.schedule', 'From a schedule'),
    },
  ]
  const seasonOptions = [
    { value: 'summer', label: t('settings.siteModes.summer', 'Summer') },
    { value: 'winter', label: t('settings.siteModes.winter', 'Winter') },
  ]
  const readingSeason = status.data?.modes.season
  const readingHoliday = status.data?.modes.holiday
  const seasonSource = status.data?.sources.season
  const holidaySource = status.data?.sources.holiday
  const asSource = (v: string): ModeSourceChoice => (v === 'schedule' ? 'schedule' : 'manual')

  const updateRange = (index: number, change: Partial<HolidayRange>): void =>
    patch({
      ranges: (draft?.ranges ?? []).map((r, i) => (i === index ? { ...r, ...change } : r)),
    })
  const rangeColumns: readonly DataColumn<HolidayRange>[] = [
    {
      key: 'from',
      header: t('settings.siteModes.rangeFrom', 'First day'),
      mobile: 'primary',
      notSortableReason: t('settings.siteModes.rangeNoSort', 'Ranges keep the order you set.'),
      render: (r, i) => (
        <Input
          type="date"
          aria-label={t('settings.siteModes.rangeFrom', 'First day')}
          value={r.from}
          onChange={(e) => updateRange(i, { from: e.target.value })}
        />
      ),
    },
    {
      key: 'to',
      header: t('settings.siteModes.rangeTo', 'Last day'),
      mobile: 'keep',
      notSortableReason: t('settings.siteModes.rangeNoSort', 'Ranges keep the order you set.'),
      render: (r, i) => (
        <Input
          type="date"
          aria-label={t('settings.siteModes.rangeTo', 'Last day')}
          value={r.to}
          onChange={(e) => updateRange(i, { to: e.target.value })}
        />
      ),
    },
    {
      key: 'remove',
      header: '',
      mobile: 'keep',
      align: 'right',
      notSortableReason: t('settings.siteModes.rangeNoSort', 'Ranges keep the order you set.'),
      render: (_r, i) => (
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('settings.siteModes.removeRange', 'Remove range')}
          onClick={() => patch({ ranges: (draft?.ranges ?? []).filter((_x, j) => j !== i) })}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      ),
    },
  ]

  return (
    <SectionCard
      headingId="settings-site-modes"
      title={t('settings.siteModes.title', 'Season and holiday')}
      icon={CalendarDays}
      testId="settings-site-modes"
    >
      <div className="space-y-3 p-3">
        {status.isError ? (
          <p role="alert" className="text-xs text-danger">
            {t(
              'settings.siteModes.readFailed',
              'The current season and holiday could not be read.',
            )}
          </p>
        ) : status.data === undefined ? (
          <p className="text-xs text-foreground-subtle">
            {t('settings.siteModes.loading', 'Reading the current season and holiday…')}
          </p>
        ) : (
          <>
            <SettingRow label={t('settings.siteModes.seasonNow', 'Season now')}>
              <span className="flex flex-wrap items-center gap-2">
                <Badge variant={readingSeason === 'summer' ? 'warning' : 'info'}>
                  {readingSeason === 'summer'
                    ? t('settings.siteModes.summer', 'Summer')
                    : t('settings.siteModes.winter', 'Winter')}
                </Badge>
                <span className="text-xs text-foreground-muted">
                  {seasonSource === undefined ? null : sourceLabel(seasonSource)}
                </span>
              </span>
            </SettingRow>
            <SettingRow label={t('settings.siteModes.holidayNow', 'Holiday now')}>
              <span className="flex flex-wrap items-center gap-2">
                <Badge variant={readingHoliday === true ? 'success' : 'neutral'}>
                  {readingHoliday === true
                    ? t('settings.siteModes.holidayYes', 'Holiday')
                    : t('settings.siteModes.holidayNo', 'Not a holiday')}
                </Badge>
                <span className="text-xs text-foreground-muted">
                  {holidaySource === undefined ? null : sourceLabel(holidaySource)}
                </span>
              </span>
            </SettingRow>
          </>
        )}

        {draft !== null && saved !== null ? (
          <>
            <SettingRow label={t('settings.siteModes.seasonSource', 'Season')}>
              <Select
                wrapperClassName="relative w-56"
                aria-label={t('settings.siteModes.seasonSource', 'Season')}
                value={draft.seasonSource}
                options={sourceOptions}
                onChange={(e) => patch({ seasonSource: asSource(e.target.value) })}
              />
            </SettingRow>
            {draft.seasonSource === 'manual' ? (
              <SettingRow label={t('settings.siteModes.seasonValue', 'Current season')}>
                <Select
                  wrapperClassName="relative w-56"
                  aria-label={t('settings.siteModes.seasonValue', 'Current season')}
                  value={draft.seasonManual}
                  options={seasonOptions}
                  onChange={(e) =>
                    patch({
                      seasonManual: e.target.value === 'winter' ? 'winter' : 'summer',
                    })
                  }
                />
              </SettingRow>
            ) : (
              <>
                <SettingRow label={t('settings.siteModes.summerStarts', 'Summer starts')}>
                  <MonthDayField
                    value={draft.summerStarts}
                    label={t('settings.siteModes.summerStarts', 'Summer starts')}
                    onChange={(next) => patch({ summerStarts: next })}
                  />
                </SettingRow>
                <SettingRow label={t('settings.siteModes.winterStarts', 'Winter starts')}>
                  <MonthDayField
                    value={draft.winterStarts}
                    label={t('settings.siteModes.winterStarts', 'Winter starts')}
                    onChange={(next) => patch({ winterStarts: next })}
                  />
                </SettingRow>
                {saved.season.source === 'schedule' ? (
                  <SettingRow label={t('settings.siteModes.override', 'Hold a value')}>
                    <span className="flex flex-wrap items-center gap-2">
                      {(['summer', 'winter'] as const).map((s) => (
                        <Button
                          key={s}
                          size="sm"
                          variant="outline"
                          disabled={setOverride.isPending}
                          onClick={() => hold({ mode: 'season', value: s })}
                        >
                          {s === 'summer'
                            ? t('settings.siteModes.holdSummer', 'Hold summer')
                            : t('settings.siteModes.holdWinter', 'Hold winter')}
                        </Button>
                      ))}
                      {saved.season.override !== undefined ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={setOverride.isPending}
                          onClick={() => hold({ mode: 'season', value: null })}
                        >
                          {t('settings.siteModes.release', 'Back to the schedule')}
                        </Button>
                      ) : null}
                    </span>
                  </SettingRow>
                ) : null}
              </>
            )}

            <SettingRow label={t('settings.siteModes.holidaySource', 'Holiday')}>
              <Select
                wrapperClassName="relative w-56"
                aria-label={t('settings.siteModes.holidaySource', 'Holiday')}
                value={draft.holidaySource}
                options={sourceOptions}
                onChange={(e) => patch({ holidaySource: asSource(e.target.value) })}
              />
            </SettingRow>
            {draft.holidaySource === 'manual' ? (
              <SettingRow label={t('settings.siteModes.holidayValue', 'It is a holiday')}>
                <Select
                  wrapperClassName="relative w-56"
                  aria-label={t('settings.siteModes.holidayValue', 'It is a holiday')}
                  value={draft.holidayManual ? 'yes' : 'no'}
                  options={[
                    {
                      value: 'no',
                      label: t('settings.siteModes.holidayNo', 'Not a holiday'),
                    },
                    {
                      value: 'yes',
                      label: t('settings.siteModes.holidayYes', 'Holiday'),
                    },
                  ]}
                  onChange={(e) => patch({ holidayManual: e.target.value === 'yes' })}
                />
              </SettingRow>
            ) : (
              <>
                <DataTable
                  columns={rangeColumns}
                  rows={draft.ranges}
                  rowKey={(_r, i) => i}
                  emptyMessage={t(
                    'settings.siteModes.noRanges',
                    'No holiday ranges: it is never a holiday.',
                  )}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const today = new Date().toISOString().slice(0, 10)
                    patch({
                      ranges: [...draft.ranges, { from: today, to: today }],
                    })
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> {t('settings.siteModes.addRange', 'Add range')}
                </Button>
                {saved.holiday.source === 'schedule' ? (
                  <SettingRow label={t('settings.siteModes.override', 'Hold a value')}>
                    <span className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={setOverride.isPending}
                        onClick={() => hold({ mode: 'holiday', value: true })}
                      >
                        {t('settings.siteModes.holdHoliday', 'Hold holiday')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={setOverride.isPending}
                        onClick={() => hold({ mode: 'holiday', value: false })}
                      >
                        {t('settings.siteModes.holdNotHoliday', 'Hold not a holiday')}
                      </Button>
                      {saved.holiday.override !== undefined ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={setOverride.isPending}
                          onClick={() => hold({ mode: 'holiday', value: null })}
                        >
                          {t('settings.siteModes.release', 'Back to the schedule')}
                        </Button>
                      ) : null}
                    </span>
                  </SettingRow>
                ) : null}
              </>
            )}

            {failure !== null ? (
              <p role="alert" className="text-xs text-danger break-words">
                {failure}
              </p>
            ) : null}
            {hosted ? null : (
              <FormSaveBar
                pendingCount={pendingCount}
                saving={setSettings.isPending}
                problem={problem}
                onSave={() =>
                  void save().catch((err: unknown) =>
                    setFailure(err instanceof Error ? err.message : String(err)),
                  )
                }
                onDiscard={discard}
              />
            )}
          </>
        ) : null}
      </div>
    </SectionCard>
  )
}
