/** A card of the weather: the place and the next rain, the temperature now, the hours to come. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { toneLook, useTileLook, warnLook } from './look'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileState, TileTone } from './types'

const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const
const SKY_SIZE = 40
/** Five hours share the width: larger words would be cut to nothing. */
const HOUR_TEXT_SCALE = 1.3

export interface WeatherHourItem {
  readonly key: number
  readonly hour: string
  readonly temperature: string
  /** With the sky, which the card does not draw for an hour. */
  readonly label: string
}

export interface WeatherNowData {
  /** The next rain, or how old the forecast is. */
  readonly head: string | null
  readonly warns: boolean
  readonly temperature: string
  readonly sky: string | null
  readonly icon: string
  readonly hours: readonly WeatherHourItem[]
  /** Said where there is no hour to list. */
  readonly noHours: string
}

export interface WeatherTileData extends TileState {
  readonly size: GridSize
  readonly name: string
  readonly nameHidden: boolean
  readonly tone: TileTone
  /** Why there is no forecast. */
  readonly note?: string
  readonly now?: WeatherNowData
}

interface WeatherTileProps {
  readonly data: WeatherTileData
  readonly onPress?: (() => void) | undefined
}

function Hours({ hours, noHours }: Pick<WeatherNowData, 'hours' | 'noHours'>): ReactElement {
  const { colors, typography } = useTileLook()
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  if (hours.length === 0) return <Text style={quiet}>{noHours}</Text>
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      {hours.map((one) => (
        <View
          key={one.key}
          testID="hour"
          accessible
          accessibilityLabel={one.label}
          style={{ alignItems: 'center' }}
        >
          <Text numberOfLines={1} maxFontSizeMultiplier={HOUR_TEXT_SCALE} style={quiet}>
            {one.hour}
          </Text>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={HOUR_TEXT_SCALE}
            style={{
              color: colors.foreground,
              fontSize: typography.size.md,
              fontWeight: typography.weight.bold,
            }}
          >
            {one.temperature}
          </Text>
        </View>
      ))}
    </View>
  )
}

export function WeatherTile({ data, onPress }: WeatherTileProps): ReactElement {
  const { colors, mode, spacing, typography } = useTileLook()
  const { now } = data
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const heading = labelOf(
    data.name,
    now?.temperature,
    now?.sky ?? undefined,
    now?.head ?? undefined,
    data.note,
    data.statusWord,
  )
  return (
    <TileBox size={data.size}>
      <View style={{ flex: 1, padding: spacing.lg, opacity: data.stale === true ? 0.55 : 1 }}>
        {onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={heading}
            onPress={onPress}
            style={FILL}
          />
        ) : null}
        <View accessible accessibilityLabel={heading} style={{ pointerEvents: 'none' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
            <Text numberOfLines={1} style={{ ...quiet, fontWeight: typography.weight.bold }}>
              {data.nameHidden ? '' : data.name}
            </Text>
            {now?.head ? (
              <Text
                numberOfLines={1}
                style={{
                  ...quiet,
                  flexShrink: 1,
                  fontWeight: typography.weight.bold,
                  ...(now.warns && { color: warnLook({ colors, mode }).fill }),
                }}
              >
                {now.head}
              </Text>
            ) : null}
          </View>
          {data.note === undefined ? null : (
            <Text numberOfLines={3} style={{ ...quiet, marginTop: spacing.md }}>
              {data.note}
            </Text>
          )}
          {now === undefined ? null : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foreground,
                  fontSize: typography.size.xxl,
                  fontWeight: typography.weight.bold,
                }}
              >
                {now.temperature}
              </Text>
              <Icon name={now.icon} size={SKY_SIZE} color={toneLook(colors, data.tone).ink} />
            </View>
          )}
        </View>
        {now === undefined ? null : (
          <View style={{ flex: 1, justifyContent: 'flex-end', pointerEvents: 'none' }}>
            <Hours hours={now.hours} noHours={now.noHours} />
          </View>
        )}
      </View>
    </TileBox>
  )
}
