/** The last day of a reading as one line: its shape, and the value of now. */
import type { DeviceTile } from '@dominevo/types'
import { Skeleton, Sparkline } from '@dominevo/ui-library'
import { ChartLine } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MissingTile, TileOfDevice } from './TileCard'
import { type DaySeries, useDaySeries } from './use-day-series'
import { useElementSize } from './use-element-size'
import { type CoreWidgetProps, textSetting } from './widget-props'

const TITLE_ROW_PX = 24
const MIN_LINE_PX = 24

interface DayLineProps {
  readonly series: DaySeries
  readonly label: string
  readonly height: number
}

function DayLine({ series, label, height }: DayLineProps): ReactNode {
  const { t } = useTranslation()
  if (series.status === 'pending') return <Skeleton className="h-full w-full" />
  if (series.status === 'failed') {
    return <p className="text-xs text-danger">{t('dashboards.chart.failed')}</p>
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
      token="primary"
      zeroBased={false}
    />
  )
}

interface DayChartProps {
  readonly deviceId: number
  readonly seriesKey: string | undefined
  readonly name: string
  readonly nameHidden: boolean
  readonly now: string | null
}

function DayChart({ deviceId, seriesKey, name, nameHidden, now }: DayChartProps): ReactNode {
  const { t } = useTranslation()
  const series = useDaySeries(deviceId, seriesKey)
  const { ref, size } = useElementSize<HTMLDivElement>()
  const title = t('dashboards.chart.title', { name })
  const height = Math.max(MIN_LINE_PX, (size?.height ?? 0) - TITLE_ROW_PX)
  return (
    <div className="h-full bg-surface p-3">
      <div ref={ref} className="h-full">
        <div className="flex h-6 items-start justify-between gap-3">
          {/* The line says it to a screen reader. */}
          <p className="truncate text-sm font-semibold text-foreground">{!nameHidden && title}</p>
          {now !== null && (
            <span className="shrink-0 text-xs tabular-nums text-foreground-muted">{now}</span>
          )}
        </div>
        <DayLine series={series} label={title} height={height} />
      </div>
    </div>
  )
}

/** A sensor says its reading as its state, anything else beside it. */
function currentReading(tile: DeviceTile): string | null {
  if (tile.state === 'unknown') return null
  if (tile.value) return tile.value.text
  return tile.kind === 'sensor-measurement' ? tile.stateText.text : null
}

export function SensorChartWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  const seriesKey = textSetting(widget, 'series')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) =>
        tile.state === 'offline' ? (
          <MissingTile
            look="offline"
            icon={ChartLine}
            name={title ?? tile.name}
            line={t('dashboards.tile.offline')}
          />
        ) : (
          <DayChart
            deviceId={deviceId}
            seriesKey={seriesKey}
            name={title ?? tile.name}
            nameHidden={widget.look?.title === 'hidden'}
            // The value of the tile is its main reading: another series has its own.
            now={seriesKey === undefined ? currentReading(tile) : null}
          />
        )
      }
    </TileOfDevice>
  )
}
