/**
 * The line of one reading over a day or a week, with its lowest and highest and its times. A touch
 * gives the value and the time there; it is a press, so a finger that scrolls the sheet takes it back.
 */
import { Sparkline, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { withUnit } from '../../dashboards/model/tenths'
import { TREND_TONE } from '../tiles/ValueTile'
import { useWords } from '../words'
import type { Chart } from './chart'
import type { Period } from './use-history'

const HEIGHT = 120
const MARK = 1

const WHEN: Readonly<Record<Period, Intl.DateTimeFormatOptions>> = {
  day: { hour: '2-digit', minute: '2-digit' },
  week: { weekday: 'short', hour: '2-digit', minute: '2-digit' },
}
const AXIS: Readonly<Record<Period, Intl.DateTimeFormatOptions>> = {
  day: WHEN.day,
  week: { weekday: 'short', day: 'numeric' },
}

interface ChartViewProps {
  readonly name: string
  readonly chart: Chart
  readonly from: number
  readonly to: number
  readonly period: Period
  readonly unit: string | null
  readonly language: string
}

export function ChartView(props: ChartViewProps): ReactElement {
  const { name, chart, from, to, period, unit, language } = props
  const { samples, low, high } = chart
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const [width, setWidth] = useState(0)
  const [touched, setTouched] = useState<number | null>(null)
  const written = (value: number): string => withUnit(value, unit, language)
  const range = text('dashboardsApp.history.range', { low: written(low), high: written(high) })
  const at = (time: number, how: Readonly<Record<Period, Intl.DateTimeFormatOptions>>): string =>
    new Intl.DateTimeFormat(language, how[period]).format(time)
  const last = samples.length - 1

  const said = (index: number): string => {
    const value = samples[index] ?? null
    const time = at(from + (index / last) * (to - from), WHEN)
    return value === null
      ? text('dashboardsApp.history.gap', { time })
      : text('dashboardsApp.history.point', { value: written(value), time })
  }
  // The line's own top and bottom, which is where its labels stand.
  const known = samples.filter((one) => one !== null)
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.xs }
  return (
    <View style={{ gap: spacing.sm }}>
      <Text
        accessibilityRole="text"
        style={{
          color: colors.foreground,
          fontSize: typography.size.md,
          fontWeight: typography.weight.bold,
        }}
      >
        {touched === null ? range : said(touched)}
      </Text>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1, minWidth: 0, height: HEIGHT }}>
          <Sparkline
            samples={samples}
            label={`${name}: ${range}`}
            height={HEIGHT}
            tone={TREND_TONE}
            fill
          />
          {touched === null ? null : (
            <View
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: Math.min(width - MARK, (touched / last) * width),
                width: MARK,
                backgroundColor: colors.foregroundMuted,
              }}
            />
          )}
          <Pressable
            testID="history-chart"
            accessibilityRole="button"
            accessibilityLabel={text('dashboardsApp.history.touch', { name })}
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            onPress={(event) => {
              // A press in a browser is a click, which names the same place `offsetX`.
              const x = event?.nativeEvent.locationX ?? event?.nativeEvent.offsetX
              if (x === undefined || width <= 0) return
              setTouched(Math.round(Math.min(1, Math.max(0, x / width)) * last))
            }}
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
          />
        </View>
        <View style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Text style={quiet}>{written(Math.max(...known))}</Text>
          <Text style={quiet}>{written(Math.min(...known))}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={quiet}>{at(from, AXIS)}</Text>
        <Text style={quiet}>{at((from + to) / 2, AXIS)}</Text>
        <Text style={quiet}>{at(to, AXIS)}</Text>
      </View>
    </View>
  )
}
