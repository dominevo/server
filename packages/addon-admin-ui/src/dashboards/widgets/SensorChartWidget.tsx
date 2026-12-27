/**
 * The last day of a reading: its shape, and the value of now. In two rows it is a large reading
 * (`large/ReadingTile.tsx`), with the same settings.
 */
import type { DeviceTile } from '@dominevo/types'
import { ChartLine, CloudOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DayLine } from './DayLine'
import { isLargeReading, ReadingTile, wordOf } from './large/ReadingTile'
import { MissingTile, TileOfDevice } from './TileCard'
import { readingOfTile } from './tile-reading'
import { useDaySeries } from './use-day-series'
import { useElementSize } from './use-element-size'
import { type SizedWidgetProps, textSetting } from './widget-props'

const TITLE_ROW_PX = 24
const MIN_LINE_PX = 24

interface DayChartProps {
  readonly deviceId: number
  readonly seriesKey: string | undefined
  readonly name: string
  readonly nameHidden: boolean
  readonly now: string | null
  /** The recorded reading `now` is of; null when it is not known. */
  readonly shownKey: string | null
}

function DayChart(props: DayChartProps): ReactNode {
  const { deviceId, seriesKey, name, nameHidden, now, shownKey } = props
  const { t, i18n } = useTranslation()
  const series = useDaySeries(deviceId, seriesKey, shownKey)
  const { ref, size } = useElementSize<HTMLDivElement>()
  const title = t('dashboards.chart.title', { name })
  // A value beside the line of another reading would be read as its own.
  const isOther = now !== null && series.status === 'ok' && series.info.key !== shownKey
  const beside = isOther
    ? t('dashboards.reading.lineOf', { word: wordOf(series.info, i18n.language) })
    : now
  const height = Math.max(MIN_LINE_PX, (size?.height ?? 0) - TITLE_ROW_PX)
  return (
    <div className="h-full bg-surface p-3">
      <div ref={ref} className="h-full">
        <div className="flex h-6 items-start justify-between gap-3">
          {/* The line says it to a screen reader. */}
          <p className="truncate text-sm font-semibold text-foreground">{!nameHidden && title}</p>
          {beside !== null && (
            <span className="shrink-0 text-xs tabular-nums text-foreground-muted">{beside}</span>
          )}
        </div>
        <DayLine series={series} label={title} height={height} token="primary" />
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

/** With room for one thing in large, a device says its state where it has no reading. */
const currentState = (tile: DeviceTile): string | null =>
  currentReading(tile) ?? (tile.state === 'unknown' ? null : tile.stateText.text)

export function SensorChartWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  const seriesKey = textSetting(widget, 'series')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) =>
        tile.state === 'offline' ? (
          <MissingTile
            look="offline"
            icon={isLargeReading(size) ? CloudOff : ChartLine}
            name={title ?? tile.name}
            line={t('dashboards.tile.offline')}
          />
        ) : isLargeReading(size) ? (
          <ReadingTile
            tile={tile}
            deviceId={deviceId}
            seriesKey={seriesKey}
            name={title ?? tile.name}
            look={widget.look}
            now={currentState(tile)}
            size={size}
          />
        ) : (
          <DayChart
            deviceId={deviceId}
            seriesKey={seriesKey}
            name={title ?? tile.name}
            nameHidden={widget.look?.title === 'hidden'}
            // The value of the tile is its main reading: another series has its own.
            now={seriesKey === undefined ? currentReading(tile) : null}
            shownKey={readingOfTile(tile)?.key ?? null}
          />
        )
      }
    </TileOfDevice>
  )
}
