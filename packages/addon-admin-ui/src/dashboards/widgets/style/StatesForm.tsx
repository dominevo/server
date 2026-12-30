/** The states a device was in for the last 24 hours, under the one its tile says it is in now. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DrawnSeries } from '../../model/history-series'
import type { GridSize } from '../../model/layout'
import { currentState } from '../../model/tile-reading'
import { wordOf } from '../large/ReadingTile'
import { TileFrame } from '../TileFrame'
import { isLit, TileIcon } from '../TileIcon'
import { unknownWordAt } from '../unknown-word'
import { DayHistory } from './complete/DayHistory'

/** From here the bands stand beside the state, and under it in a narrower one. */
const WIDE = 4

export interface StatesFormProps {
  readonly tile: DeviceTile
  readonly deviceId: number
  readonly series: DrawnSeries
  /** The reading was not chosen: it is of the state of the device, which the tile says. */
  readonly isMain: boolean
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

export function StatesForm(props: StatesFormProps): ReactNode {
  const { tile, deviceId, series, isMain, name, look, size } = props
  const { t, i18n } = useTranslation()
  // The history is minutes behind: it says what the bands are of, and never how the device is now.
  const line = isMain
    ? (currentState(tile) ?? t(unknownWordAt(size.w)))
    : wordOf(series, i18n.language)
  const nameHidden = look?.title === 'hidden'
  const history = (
    <DayHistory
      deviceId={deviceId}
      series={series}
      label={t('dashboards.chart.title', { name })}
      totals={false}
    />
  )
  const drawnAs = isLit(tile) ? 'lit' : 'plain'
  if (size.h > 1) {
    return (
      <TileFrame
        look={drawnAs}
        icon={<TileIcon tile={tile} look={look} unknown={tile.state === 'unknown'} />}
        name={name}
        nameHidden={nameHidden}
        line={line}
      >
        <div className="absolute inset-x-3 bottom-3 top-15">{history}</div>
      </TileFrame>
    )
  }
  const wide = size.w >= WIDE
  return (
    <div
      data-look={drawnAs}
      className={cn(
        'flex h-full bg-surface',
        wide ? 'items-center gap-4 p-3' : 'flex-col px-3 py-2',
      )}
    >
      <div className={wide ? 'w-28 shrink-0' : 'min-w-0'}>
        <p className={nameHidden ? 'sr-only' : 'truncate text-xs leading-4 text-foreground-muted'}>
          {name}
        </p>
        <p className="truncate text-sm font-semibold leading-4.5 text-foreground">{line}</p>
      </div>
      <div className={wide ? 'h-16 min-w-0 flex-1' : 'min-h-0 flex-1'}>{history}</div>
    </div>
  )
}
