/** A reading as a big number, with its trend along the bottom where the tile has the height. */
import { Sparkline, type SparklineTone } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { useTileLook, warnLook } from './look'
import { nameLinesIn } from './name-lines'
import { openerActions } from './parts'
import { isBlind, knownOf, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState } from './types'

const TREND_HEIGHT = 62
/** A number cut short says something else: it grows only as far as it still fits. */
const VALUE_TEXT_SCALE = 1.3

/** The colour of the line of a reading, on a tile and in the chart of its sheet. */
export const TREND_TONE: SparklineTone = 'info'

export interface ValueTileData extends TileState {
  readonly size: GridSize
  readonly title: string
  /** Already written, with its unit; `null` = none to write. */
  readonly value: string | null
  /** Under the number; where there is no number it says why, in the number's place. */
  readonly line: string
  /** Something to look at: the whole tile takes the warning colour. */
  readonly warns?: boolean
  /** The number alone asks to be seen. */
  readonly valueTone?: 'warning' | 'danger'
  /** The title is read aloud and not drawn. */
  readonly titleHidden?: boolean
  /** Words in the place of the number that need their whole sentence: three lines, under one of title. */
  readonly wraps?: boolean
  readonly samples?: readonly (number | null)[]
  readonly trendLabel?: string
  readonly trendTone?: SparklineTone
}

interface ValueTileProps extends Pick<TileActions, 'onPress' | 'onLongPress' | 'openLabel'> {
  readonly data: ValueTileData
}

export function ValueTile({ data, onPress, onLongPress, openLabel }: ValueTileProps): ReactElement {
  const { colors, mode, spacing, typography } = useTileLook()
  const value = knownOf(data, data.value)
  const warns = data.warns === true && !isBlind(data)
  const tall = data.size.h > 1
  const warn = warnLook({ colors, mode })
  const ink = warns ? warn.ink : data.valueTone ? colors[data.valueTone] : colors.foreground
  const wraps = data.wraps === true && value === null
  const quiet = warns ? warn.quiet : colors.foregroundMuted
  const trend = tall && !isBlind(data) ? data.samples : undefined
  // Something to look at is said in words, smaller than a number.
  const big = warns ? typography.size.lg : tall ? typography.size.xxl : typography.size.xl
  // A number with its line leaves no room; words in its place do.
  const { fontScale } = useWindowDimensions()
  const titleLines = nameLinesIn(data.size, fontScale, {
    name: typography.size.md,
    under: value === null ? big : big + typography.size.sm,
    gap: spacing.lg,
  })
  return (
    <TileBox size={data.size} wash={warns ? warn : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(data.title, value, data.line, data.statusWord)}
        accessibilityState={{ disabled: !onPress && !onLongPress }}
        onPress={onPress}
        onLongPress={onLongPress}
        {...openerActions(onLongPress, openLabel)}
        style={{
          flex: 1,
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.lg,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        {data.titleHidden === true ? null : (
          <Text
            numberOfLines={wraps ? 1 : titleLines}
            style={{
              color: quiet,
              fontSize: typography.size.md,
              fontWeight: typography.weight.medium,
            }}
          >
            {data.title}
          </Text>
        )}
        <Text
          numberOfLines={wraps ? 3 : 1}
          maxFontSizeMultiplier={VALUE_TEXT_SCALE}
          style={{
            color: value === null ? quiet : ink,
            fontSize: value === null ? (wraps ? typography.size.sm : typography.size.lg) : big,
            fontWeight: typography.weight.bold,
          }}
        >
          {value ?? data.line}
        </Text>
        {value === null ? null : (
          <Text numberOfLines={1} style={{ color: quiet, fontSize: typography.size.sm }}>
            {data.line}
          </Text>
        )}
      </Pressable>
      {trend ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, pointerEvents: 'none' }}>
          <Sparkline
            samples={trend}
            label={data.trendLabel ?? data.title}
            height={TREND_HEIGHT}
            tone={data.trendTone ?? TREND_TONE}
            fill
          />
        </View>
      ) : null}
    </TileBox>
  )
}
