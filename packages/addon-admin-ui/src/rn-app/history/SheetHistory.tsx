/**
 * "Chart and details", the last row of a device's sheet: closed until it is pressed, and nothing is
 * read while it is. Open, it draws the day or the week of a reading the hub keeps of the device, and
 * for a lock its last openings.
 */
import type { DeviceHistorySeriesInfo, DeviceTile } from '@dominevo/types'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useDashboardHost, useHubConnected } from '../../dashboards/data/host'
import { useSeriesList } from '../../dashboards/data/use-series'
import { chartedReadingOf } from '../../dashboards/model/tile-reading'
import { SegmentedControl } from '../kit-parts'
import { PERSON } from '../native-host'
import { TOUCH } from '../tiles/parts'
import { useWords } from '../words'
import { ChartView } from './ChartView'
import { LockOpenings } from './LockOpenings'
import { Quiet, Unread } from './read-state'
import { type Period, useChart } from './use-history'

const CHEVRON = 18

interface SheetHistoryProps {
  /** The device the tile stands for. */
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly open: boolean
  readonly onToggle: () => void
}

interface ReadingsProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly series: readonly DeviceHistorySeriesInfo[]
}

interface ReadingProps {
  readonly deviceId: number
  readonly info: DeviceHistorySeriesInfo
  readonly period: Period
}

function Reading({ deviceId, info, period }: ReadingProps): ReactElement {
  const text = useWords()
  const { language } = useDashboardHost()
  const { data, error, refetch } = useChart(deviceId, info, period)
  if (!data) return <Unread error={error} onRetry={() => void refetch()} />
  const { chart, from, to } = data
  if (!chart) return <Quiet>{text('dashboardsApp.history.empty')}</Quiet>
  return (
    <ChartView
      key={`${info.key}:${period}`}
      name={info.displayName}
      chart={chart}
      from={from}
      to={to}
      period={period}
      unit={info.unit}
      language={language}
    />
  )
}

function Readings({ deviceId, tile, series }: ReadingsProps): ReactElement | null {
  const text = useWords()
  const { language } = useDashboardHost()
  const [period, setPeriod] = useState<Period>('day')
  const [chosen, setChosen] = useState<string | null>(null)
  // The reading the tile says, until another is chosen.
  const key = chosen ?? chartedReadingOf(tile, language).shown?.key
  const info = series.find((one) => one.key === key) ?? series[0]
  if (!info) return null
  return (
    <>
      <SegmentedControl
        options={[
          { value: 'day', label: text('dashboardsApp.history.day') },
          { value: 'week', label: text('dashboardsApp.history.week') },
        ]}
        value={period}
        onChange={setPeriod}
        size="sm"
      />
      {series.length > 1 ? (
        <SegmentedControl
          options={series.map((one) => ({ value: one.key, label: one.displayName }))}
          value={info.key}
          onChange={setChosen}
          size="sm"
        />
      ) : (
        <Quiet>{info.displayName}</Quiet>
      )}
      <Reading deviceId={deviceId} info={info} period={period} />
    </>
  )
}

function Opened({ deviceId, tile }: Pick<SheetHistoryProps, 'deviceId' | 'tile'>): ReactElement {
  const { spacing } = useKitTheme()
  const text = useWords()
  const { language } = useDashboardHost()
  const { data, error, refetch } = useSeriesList(PERSON, deviceId, useHubConnected())
  const series = data?.filter((one) => one.scope === '' && one.kind === 'gauge')
  const lock = tile.kind === 'lock'
  return (
    <View style={{ gap: spacing.md }}>
      {series === undefined ? (
        <Unread error={error} onRetry={() => void refetch()} />
      ) : series.length > 0 ? (
        <Readings deviceId={deviceId} tile={tile} series={series} />
      ) : lock ? null : (
        <Quiet>{text('dashboardsApp.history.none')}</Quiet>
      )}
      {lock ? <LockOpenings deviceId={deviceId} language={language} /> : null}
    </View>
  )
}

export function SheetHistory(props: SheetHistoryProps): ReactElement {
  const { deviceId, tile, open, onToggle } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const title = text('dashboardsApp.sheet.history')
  return (
    <View style={{ alignSelf: 'stretch', gap: spacing.md }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: TOUCH,
        }}
      >
        <Text
          style={{
            color: colors.foregroundMuted,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {title}
        </Text>
        <Icon
          name={open ? 'chevron-down' : 'chevron-up'}
          size={CHEVRON}
          color={colors.foregroundMuted}
        />
      </Pressable>
      {open ? <Opened deviceId={deviceId} tile={tile} /> : null}
    </View>
  )
}
