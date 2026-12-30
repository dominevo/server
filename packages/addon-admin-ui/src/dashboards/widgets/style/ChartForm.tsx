/** A reading with the line of its day, in one row or in more. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { cn, Skeleton } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../contexts/auth-context'
import { useSeriesList } from '../../data/use-series'
import { isDrawnSeries } from '../../model/history-series'
import type { GridSize } from '../../model/layout'
import { chartedReadingOf } from '../../model/tile-reading'
import { DayLine } from '../DayLine'
import { type ReadingOptions, ReadingTile, useReading } from '../large/ReadingTile'
import { isLit } from '../TileIcon'
import { unknownWordAt } from '../unknown-word'
import { useElementSize } from '../use-element-size'
import { historiesOf } from './complete/history-parts'
import { StatesForm } from './StatesForm'

/** From here the line stands beside its value, and under it in a narrower one. */
const WIDE = 4
/** From here the line has its values and its hours at the sides. */
const AXES: GridSize = { w: 6, h: 3 }
const MIN_LINE_PX = 24

export interface ChartFormProps {
  readonly tile: DeviceTile
  readonly deviceId: number
  readonly seriesKey: string | undefined
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

interface ChartStripProps extends ReadingOptions {
  readonly tile: DeviceTile
  readonly name: string
  readonly nameHidden: boolean
  readonly columns: number
}

function ChartStrip(props: ChartStripProps): ReactNode {
  const { tile, name, nameHidden, columns } = props
  const { t } = useTranslation()
  const wide = columns >= WIDE
  const { series, value, unknown, note } = useReading(props)
  const { ref, size: room } = useElementSize<HTMLDivElement>()
  const said = unknown ? t(unknownWordAt(columns)) : note
  const isDrawn = series.status === 'ok' && series.points.length > 0
  const notes = said !== null && (
    <span className="min-w-0 truncate text-xs leading-4 text-foreground-muted">{said}</span>
  )
  return (
    <div
      data-look={unknown ? 'unknown' : isLit(tile) ? 'lit' : 'plain'}
      className={cn('relative h-full bg-surface', wide && 'flex items-center gap-4 p-3')}
    >
      <div className={wide ? 'flex w-28 shrink-0 flex-col' : 'px-3 pt-2.5'}>
        <p className={nameHidden ? 'sr-only' : 'truncate text-xs leading-4 text-foreground-muted'}>
          {name}
        </p>
        <div className="flex min-w-0 items-baseline gap-2">
          {value !== null && (
            <p className="shrink-0 text-2xl font-semibold leading-7.5 tabular-nums text-foreground">
              {value}
            </p>
          )}
          {!wide && notes}
        </div>
        {wide && notes}
      </div>
      <div
        ref={ref}
        className={
          wide
            ? 'relative flex h-16 min-w-0 flex-1 items-center overflow-hidden'
            : // The line goes to the edges; words do not.
              cn(
                'absolute bottom-0 overflow-hidden',
                isDrawn ? 'inset-x-0 h-9' : 'inset-x-3 flex h-11 items-center',
              )
        }
      >
        <DayLine
          series={series}
          label={t('dashboards.chart.title', { name })}
          height={Math.max(MIN_LINE_PX, room?.height ?? 0)}
          area
          brief={!wide}
        />
      </div>
    </div>
  )
}

/** What the value of their tile is of has a line; of any other device the hub says what it keeps. */
const HAS_LINE: ReadonlySet<DeviceTile['kind']> = new Set([
  'sensor-measurement',
  'climate',
  'water-heater',
])

export function ChartForm(props: ChartFormProps): ReactNode {
  const { tile, deviceId, seriesKey, name, look, size } = props
  const callerId = useAuth().user?.id ?? ''
  const isMain = seriesKey === undefined
  const isAsked = !isMain || !HAS_LINE.has(tile.kind)
  const list = useSeriesList(callerId, isAsked ? deviceId : undefined)
  if (!isAsked) return <LineForm {...props} />
  // Once it failed the line stays and says so: what reads it again there would otherwise bring this
  // back, and its end the line, over and over.
  if (!list.isFetched) {
    return (
      <div className="h-full bg-surface p-3" aria-busy>
        <Skeleton className="h-full w-full" />
      </div>
    )
  }
  const kept = list.data ?? []
  const series = isMain
    ? historiesOf(tile, kept, null)[0]
    : kept.filter(isDrawnSeries).find(({ key }) => key === seriesKey)
  if (series === undefined) return <LineForm {...props} />
  if (series.kind === 'gauge') return <LineForm {...props} seriesKey={series.key} />
  return (
    <StatesForm
      tile={tile}
      deviceId={deviceId}
      series={series}
      isMain={isMain}
      name={name}
      look={look}
      size={size}
    />
  )
}

function LineForm(props: ChartFormProps): ReactNode {
  const { tile, deviceId, seriesKey, name, look, size } = props
  const { i18n } = useTranslation()
  const reading = { deviceId, seriesKey, ...chartedReadingOf(tile, i18n.language) }
  if (size.h === 1) {
    return (
      <ChartStrip
        {...reading}
        tile={tile}
        name={name}
        nameHidden={look?.title === 'hidden'}
        columns={size.w}
      />
    )
  }
  return (
    <ReadingTile
      {...reading}
      tile={tile}
      name={name}
      look={look}
      size={size}
      axes={size.w >= AXES.w && size.h >= AXES.h}
    />
  )
}
