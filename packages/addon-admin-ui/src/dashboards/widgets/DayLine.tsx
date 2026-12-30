/** The line of a day, or why there is none. */
import {
  cn,
  Skeleton,
  Sparkline,
  type SparklineProps,
  TimeSeriesChart,
  type TimeSeriesDef,
} from '@dominevo/ui-library'
import { type ReactNode, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { withUnit } from '../model/tenths'
import { NotReadLink, TileLink } from './TileLink'
import type { Day, DaySeries } from './use-day-series'

export interface DayLineProps extends Pick<SparklineProps, 'token' | 'area'> {
  readonly series: DaySeries
  readonly label: string
  readonly height: number
  /** With its values and its hours at the sides, where there is room for them. */
  readonly axes?: boolean
  /** Two cells wide: what went wrong is said in fewer words. */
  readonly brief?: boolean
}

type FormatValue = (value: number, unit: string | null) => string

/** A number of the line, as the tile over it writes its own. */
function useFormatValue(): FormatValue {
  const { language } = useTranslation().i18n
  return useCallback((value, unit) => withUnit(value, unit, language), [language])
}

/** Over the plot the chart keeps a line of its own, empty here. */
const CHART_HEAD_PX = 4

interface DayChartProps extends Pick<DayLineProps, 'label' | 'height'> {
  readonly day: Day
}

function DayChart({ day, label, height }: DayChartProps): ReactNode {
  const formatValue = useFormatValue()
  const { points, unit } = day
  const series = useMemo<readonly TimeSeriesDef[]>(
    () => [
      { id: 'day', label, unit, colorIndex: 0, points: points.map(({ x, v }) => ({ t: x, v })) },
    ],
    [points, unit, label],
  )
  return (
    <TimeSeriesChart
      title={label}
      hideTitle
      hideValue
      area
      series={series}
      height={height - CHART_HEAD_PX}
      formatValue={formatValue}
    />
  )
}

export function DayLine(props: DayLineProps): ReactNode {
  const { series, label, height, token, area, axes = false, brief = false } = props
  const { t } = useTranslation()
  const formatValue = useFormatValue()
  const words = cn('text-xs text-foreground-muted', brief && 'leading-4')
  if (series.status === 'pending') return <Skeleton className="h-full w-full" />
  if (series.status === 'failed') {
    if (brief) {
      return (
        <p className={words}>
          <NotReadLink onPress={series.retry} />
        </p>
      )
    }
    return (
      <p className={words}>
        <span className="text-danger">{t('dashboards.chart.failed')}</span>{' '}
        <TileLink onPress={series.retry} inPicture={null}>
          {t('common.retry')}
        </TileLink>
      </p>
    )
  }
  if (series.status === 'denied') {
    return <p className={words}>{t('dashboards.chart.denied')}</p>
  }
  if (series.status !== 'ok' || series.points.length === 0) {
    return <p className={words}>{t('dashboards.chart.none')}</p>
  }
  if (axes) return <DayChart day={series} label={label} height={height} />
  return (
    <Sparkline
      points={series.points}
      ariaLabel={label}
      height={height}
      widthClassName="w-full"
      unit={series.unit ?? undefined}
      formatValue={formatValue}
      xIsTime
      token={token}
      area={area}
      zeroBased={false}
    />
  )
}
