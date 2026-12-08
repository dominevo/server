/**
 * Under the sensor rows of the daylight card: when the draft's values would
 * have switched day and night over the sensor's last 7 days.
 *
 * The recorded readings come through `deviceHistory.query` (the same read the
 * History views use), once per sensor: the thresholds are NOT part of the query,
 * so editing them recomputes `estimateSwitchTimes` locally without a refetch.
 * Every way of having no number is said apart: history not installed, still
 * reading, the read failed, the sensor never recorded anything, or it recorded
 * but never switched both ways (D315, D393). A failed read is never "no data".
 */
import {
  anchorNow,
  useCapabilityPresence,
  useSystemGetSiteLocation,
  useTrpcClient,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DaylightSensorPick } from './daylight-draft'
import { type HistorySample, type SwitchRule, estimateSwitchTimes } from './daylight-estimate'

const DAY_MS = 86_400_000
const WINDOW_DAYS = 7
const MAX_POINTS = 5000

export interface DaylightSwitchEstimateProps {
  readonly sensor: DaylightSensorPick | null
  readonly rule: SwitchRule
}

function clock(minute: number): string {
  const h = Math.floor(minute / 60)
  const m = minute % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function DaylightSwitchEstimate({
  sensor,
  rule,
}: DaylightSwitchEstimateProps): React.ReactElement | null {
  const { t, i18n } = useTranslation()
  const client = useTrpcClient()
  const presence = useCapabilityPresence('device-history')
  // The site's zone (system.getSiteLocation) when the hub states one, else the viewer's own.
  const siteZone = useSystemGetSiteLocation().data?.timeZone
  const locale = i18n.language
  const timeZone = siteZone ?? new Intl.DateTimeFormat(locale).resolvedOptions().timeZone
  const zone = useMemo(() => ({ timeZone, locale }), [timeZone, locale])
  // Anchored so the query key is stable between renders.
  const to = useMemo(() => anchorNow(Date.now(), WINDOW_DAYS * DAY_MS), [])
  const history = useQuery({
    queryKey: ['daylight-estimate', sensor?.deviceId, sensor?.cap, sensor?.fieldPath, to],
    enabled: presence === 'present' && sensor !== null,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<readonly HistorySample[]> => {
      if (sensor === null) return []
      const result = await client.deviceHistory.query.query({
        deviceId: sensor.deviceId,
        key: `cap:${sensor.cap}.${sensor.fieldPath}`,
        from: to - WINDOW_DAYS * DAY_MS,
        to,
        resolution: 'auto',
        maxPoints: MAX_POINTS,
      })
      // One series per scope; a light sensor has one. A rollup bucket stands for its mean.
      const points = result.series[0]?.points ?? []
      return points.flatMap((p): HistorySample[] => {
        const value = p.twMean ?? p.mean
        return value === null ? [] : [{ t: p.t, value }]
      })
    },
  })
  const samples = history.data
  const estimate = useMemo(
    () => (samples === undefined ? null : estimateSwitchTimes(samples, rule, zone)),
    [samples, rule.darkBelow, rule.hysteresis, rule.minDwellMin, zone], // eslint-disable-line react-hooks/exhaustive-deps -- the rule's fields, not its identity
  )

  if (sensor === null) return null

  let body: string
  let tone = 'text-foreground-muted'
  if (presence === 'pending' || (presence === 'present' && history.isPending)) {
    body = t('settings.daylight.estimate.loading', "Reading the sensor's history…")
  } else if (presence === 'absent') {
    body = t(
      'settings.daylight.estimate.noHistoryAddon',
      'History is not recorded on this system, so the switch times cannot be estimated.',
    )
  } else if (presence === 'unknown') {
    body = t(
      'settings.daylight.estimate.presenceUnknown',
      'Could not tell whether history is available, so the switch times cannot be estimated.',
    )
    tone = 'text-warning'
  } else if (history.isError) {
    body = t(
      'settings.daylight.estimate.readFailed',
      "The sensor's history could not be read ({{error}}), so there is no estimate.",
      {
        error: history.error instanceof Error ? history.error.message : String(history.error),
      },
    )
    tone = 'text-danger'
  } else if (estimate === null) {
    body = t('settings.daylight.estimate.loading', "Reading the sensor's history…")
  } else if (estimate.kind === 'no-history') {
    body = t(
      'settings.daylight.estimate.noReadings',
      'This sensor has no recorded readings in the last 7 days, so there is no estimate.',
    )
  } else if (estimate.kind === 'no-complete-day') {
    body = t(
      'settings.daylight.estimate.noCompleteDay',
      'The sensor has {{samples}} readings over {{days}} calendar days, but with these values no day switches both to day and to night, so there is no estimate.',
      { samples: estimate.samples, days: estimate.days },
    )
  } else {
    body = t(
      'settings.daylight.estimate.ok',
      'With these values it would switch to day around {{day}} and to night around {{night}} (times in {{zone}}, approximate as history may be averaged; median of the {{days}} complete days with both switches within the last 7 days).',
      {
        zone: timeZone,
        day: clock(estimate.dayAtMinute),
        night: clock(estimate.nightAtMinute),
        days: estimate.days,
      },
    )
    tone = 'text-foreground'
  }

  return (
    <p className={`text-xs ${tone}`} data-testid="daylight-switch-estimate" aria-live="polite">
      {body}
    </p>
  )
}
