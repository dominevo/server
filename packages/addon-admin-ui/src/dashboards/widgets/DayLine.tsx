/** The line of a day, or why there is none. */
import { Skeleton, Sparkline, type SparklineProps } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TileLink } from './TileLink'
import type { DaySeries } from './use-day-series'

export interface DayLineProps extends Pick<SparklineProps, 'token' | 'area'> {
  readonly series: DaySeries
  readonly label: string
  readonly height: number
}

export function DayLine({ series, label, height, token, area }: DayLineProps): ReactNode {
  const { t } = useTranslation()
  if (series.status === 'pending') return <Skeleton className="h-full w-full" />
  if (series.status === 'failed') {
    return (
      <p className="text-xs text-foreground-muted">
        <span className="text-danger">{t('dashboards.chart.failed')}</span>{' '}
        <TileLink onPress={series.retry} inPicture={null}>
          {t('common.retry')}
        </TileLink>
      </p>
    )
  }
  if (series.status === 'denied') {
    return <p className="text-xs text-foreground-muted">{t('dashboards.tile.unavailable')}</p>
  }
  if (series.status !== 'ok' || series.points.length === 0) {
    return <p className="text-xs text-foreground-muted">{t('dashboards.chart.none')}</p>
  }
  return (
    <Sparkline
      points={series.points}
      ariaLabel={label}
      height={height}
      widthClassName="w-full"
      unit={series.unit ?? undefined}
      xIsTime
      token={token}
      area={area}
      zeroBased={false}
    />
  )
}
