/** A reading with room for its day: the value in large, between what it was, over its line. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { cn, parseCapKey } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../../data/page-tiles'
import type { GridSize } from '../../model/layout'
import { withUnit } from '../../model/tenths'
import type { TileReading } from '../../model/tile-reading'
import { DayLine } from '../DayLine'
import { TileFrame } from '../TileFrame'
import { isLit, TileIcon } from '../TileIcon'
import { unknownWordAt } from '../unknown-word'
import { type DayRange, type DaySeries, useDaySeries } from '../use-day-series'
import { useElementSize } from '../use-element-size'
import { fieldWord } from '../vocab-words'
import { BigValue } from './BigValue'

const MIN_LINE_PX = 24
/** The value stands beside the name from this width, and under it in a narrower one. */
const BESIDE_NAME = 4

/** In one row there is room for the line and its name only. */
export const isLargeReading = ({ w, h }: GridSize): boolean => w >= 2 && h >= 2

export interface ReadingOptions {
  readonly deviceId: number
  /** The reading chosen for it; without one, the one the tile shows. */
  readonly seriesKey: string | undefined
  /** What the tile reads; null when nobody knows. */
  readonly now: string | null
  /** The recorded reading `now` is of; null when it cannot be told. */
  readonly shown: TileReading | null
}

export interface ReadingTileProps extends ReadingOptions {
  readonly tile: DeviceTile
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
  /** The values and the hours at the sides of the line. */
  readonly axes?: boolean
}

type SeriesInfo = Extract<DaySeries, { readonly status: 'ok' }>['info']

/** "Humidity", in the language of the person where the vocabulary has the word. */
export function wordOf({ key, displayName }: SeriesInfo, language: string): string {
  const field = parseCapKey(key)
  return (field && fieldWord(field.cap, field.field, language)) ?? displayName
}

const withValue = ({ low, high }: DayRange, value: number | null): DayRange =>
  value === null ? { low, high } : { low: Math.min(low, value), high: Math.max(high, value) }

/** "Last 24 hours, 18.5° to 22°": a chosen reading says which one it is. */
function useDayText(): (series: DaySeries, isChosen: boolean, present: number | null) => string {
  const { t, i18n } = useTranslation()
  return (series, isChosen, present) => {
    if (series.status !== 'ok') return ''
    const { unit, info } = series
    const range = series.range && withValue(series.range, present)
    const word = isChosen ? wordOf(info, i18n.language) : null
    if (range === null) return word ?? t('dashboards.reading.nothing')
    const [low, high] = [range.low, range.high].map((one) => withUnit(one, unit, i18n.language))
    const span = low === high ? low : t('dashboards.reading.span', { low, high })
    return word === null
      ? t('dashboards.reading.day', { span })
      : t('dashboards.reading.dayOf', { word, span })
  }
}

export interface Reading {
  readonly series: DaySeries
  /** What it reads now; null while that is not known yet. */
  readonly value: string | null
  readonly unknown: boolean
  /** What the line is of, where that is not simply what the tile shows. */
  readonly note: string | null
  /** "Humidity": what the line is of. */
  readonly word: string
  /** What there is to say of the day. */
  readonly day: string
}

/** A value and the line of its day, which is never passed off as that of another reading. */
export function useReading({ deviceId, seriesKey, now, shown }: ReadingOptions): Reading {
  const { t, i18n } = useTranslation()
  const { stale } = usePageTilesContext()
  const series = useDaySeries(deviceId, seriesKey, shown?.key ?? null)
  const dayText = useDayText()
  const isChosen = seriesKey !== undefined
  // The tile knows nothing of a chosen reading, nor the reading of the state of the tile.
  const unknown = !isChosen && now === null
  const own = series.status === 'ok' ? withUnit(series.last, series.unit, i18n.language) : null
  const value = isChosen ? own : (now ?? '—')
  const word = series.status === 'ok' ? wordOf(series.info, i18n.language) : ''
  // The line is of another reading than the value: it says which, and no range that is not of it.
  const isOther = !isChosen && series.status === 'ok' && series.info.key !== shown?.key
  const present = !isChosen && !stale ? (shown?.value ?? null) : null
  const of = isOther ? t('dashboards.reading.lineOf', { word }) : word
  return {
    series,
    value,
    unknown,
    note: isOther || isChosen ? of : null,
    word: of,
    day: isOther ? of : dayText(series, isChosen, present),
  }
}

export function ReadingTile(props: ReadingTileProps): ReactNode {
  const { tile, name, look, size, axes = false } = props
  const { t } = useTranslation()
  const { series, value, unknown, word, day } = useReading(props)
  const { ref, size: room } = useElementSize<HTMLDivElement>()
  const wide = size.w >= BESIDE_NAME
  const line = unknown ? t(unknownWordAt(size.w)) : wide ? day : word
  return (
    <TileFrame
      look={unknown ? 'unknown' : isLit(tile) ? 'lit' : 'plain'}
      icon={<TileIcon tile={tile} look={look} unknown={unknown} />}
      name={name}
      nameHidden={look?.title === 'hidden'}
      line={line}
      trailing={wide && value !== null && <BigValue>{value}</BigValue>}
    >
      {!wide && value !== null && (
        <BigValue className="absolute inset-x-3 top-14">{value}</BigValue>
      )}
      <div
        ref={ref}
        className={cn('absolute inset-x-3 bottom-3 overflow-hidden', wide ? 'top-15' : 'top-25')}
      >
        <DayLine
          series={series}
          label={t('dashboards.chart.title', { name })}
          height={Math.max(MIN_LINE_PX, room?.height ?? 0)}
          area
          axes={axes}
        />
      </div>
    </TileFrame>
  )
}
