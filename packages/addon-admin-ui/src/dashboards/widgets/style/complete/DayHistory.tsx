/** The last 24 hours of one reading: its line, or the states it was in as bands. */
import {
  booleanLabels,
  parseCapKey,
  Skeleton,
  StateTimeline,
  useUiText,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type DrawnSeries, statesAtRest } from '../../../model/history-series'
import { DayLine } from '../../DayLine'
import { NotReadLink } from '../../TileLink'
import { useDaySeries } from '../../use-day-series'
import { useElementSize } from '../../use-element-size'
import { valueWord } from '../../vocab-words'
import { useDayStates } from './use-day-states'

const LEAST_PX = 48
/** The times in each state, under the bands. */
const TOTALS_PX = 28

export interface DayHistoryProps {
  readonly deviceId: number
  readonly series: DrawnSeries
  readonly label: string
  /** With how long it was in each state, where nothing else needs the room. */
  readonly totals: boolean
}

interface SizedProps extends DayHistoryProps {
  readonly height: number
}

function DayOfValues({ deviceId, series, label, height }: SizedProps): ReactNode {
  const day = useDaySeries(deviceId, series.key, null)
  return <DayLine series={day} label={label} height={height} area axes />
}

/** The words for the states of a reading: "closed" and "open" for a door. */
export function useStateLabel(series: DrawnSeries): (state: string) => string {
  const { i18n } = useTranslation()
  const uiText = useUiText()
  if (series.kind === 'boolean') {
    const { on, off } = booleanLabels(series.key, uiText)
    return (state) => (state === 'true' ? on : off)
  }
  const key = parseCapKey(series.key)
  return (state) => (key && valueWord(key.cap, key.field, state, i18n.language)) ?? state
}

function DayOfStates({ deviceId, series, label, totals, height }: SizedProps): ReactNode {
  const { t } = useTranslation()
  const stateLabel = useStateLabel(series)
  const day = useDayStates(deviceId, series)
  if (day.status === 'pending') return <Skeleton className="h-full w-full" />
  if (day.status === 'failed') {
    return (
      <p className="text-xs text-foreground-muted">
        <NotReadLink onPress={day.retry} />
      </p>
    )
  }
  const { range, row } = day
  const isBoolean = series.kind === 'boolean'
  return (
    <StateTimeline
      title={label}
      bare
      hideTotals={!totals}
      plotHeight={totals ? height - TOTALS_PX : height}
      range={range}
      emptyMessage={t('dashboards.reading.nothing')}
      rows={[
        {
          id: series.key,
          label,
          kind: isBoolean ? 'boolean' : 'enum',
          states: row.states,
          segments: row.segments,
          totals: row.totals,
          atRest: statesAtRest(row.states),
          stateLabel,
        },
      ]}
    />
  )
}

export function DayHistory(props: DayHistoryProps): ReactNode {
  const { ref, size } = useElementSize<HTMLDivElement>()
  const height = Math.max(LEAST_PX, Math.floor(size?.height ?? 0))
  const Day = props.series.kind === 'gauge' ? DayOfValues : DayOfStates
  return (
    // What is measured is the room there is, and never what is drawn in it.
    <div ref={ref} className="relative h-full">
      <div className="absolute inset-0 overflow-hidden">
        <Day {...props} height={height} />
      </div>
    </div>
  )
}
