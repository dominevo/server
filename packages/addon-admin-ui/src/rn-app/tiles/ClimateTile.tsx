/** A thermostat: the ring of the room's temperature, the target in words, a step down and up. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { Path, Svg } from 'react-native-svg'
import type { GridSize } from '../../dashboards/model/layout'
import { arcTo } from './arc'
import { useTileLook } from './look'
import { openerActions, TitleRow, TOUCH } from './parts'
import { commandOf, knownOf, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState } from './types'

const RING = 148
const STROKE = 12
const RING_TOP = 36
const LINE = 1.25
const BUTTONS_DOWN = 90
const STEP = 34
/** The words inside the ring grow no further than the ring has room for. */
const RING_TEXT_SCALE = 1.2
/** How far down the ring its two lines reach: the buttons follow them as they grow. */
const RING_WORDS = 60

export interface ClimateTileData extends TileState {
  readonly size: GridSize
  readonly title: string
  /** The temperature of the room, written; `null` = none to write. */
  readonly value: string | null
  /** What it moves towards, or why there is no temperature. */
  readonly line: string
  /** The temperature of the room and the range the ring stands for. */
  readonly current: number | null
  readonly min: number
  readonly max: number
  readonly tone: 'heat' | 'info' | 'neutral'
  readonly downLabel: string
  readonly upLabel: string
}

interface ClimateTileProps extends Pick<TileActions, 'onLongPress' | 'openLabel' | 'onAsk'> {
  readonly data: ClimateTileData
  readonly onStep?: (by: -1 | 1) => void
}

export function ClimateTile({
  data,
  onStep,
  onAsk,
  onLongPress,
  openLabel,
}: ClimateTileProps): ReactElement {
  const { colors, spacing, typography, radius } = useTileLook()
  const value = knownOf(data, data.value)
  const { fontScale } = useWindowDimensions()
  // Under the title whatever size the person reads at.
  const ringTop = Math.max(
    RING_TOP,
    spacing.lg + typography.size.md * LINE * fontScale + spacing.sm,
  )
  const current = knownOf(data, data.current)
  const part =
    current === null || data.max <= data.min ? 0 : (current - data.min) / (data.max - data.min)
  const center = RING / 2
  const ring = (RING - STROKE) / 2
  const track = arcTo(1, center, ring) ?? ''
  const filled = arcTo(part, center, ring)
  const color =
    data.tone === 'heat'
      ? colors.heat
      : data.tone === 'info'
        ? colors.info
        : colors.foregroundSubtle
  const button = (by: -1 | 1, label: string, icon: string): ReactElement => {
    const step = commandOf(data, onAsk, { kind: 'step', by }, onStep && (() => onStep(by)))
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !step }}
        disabled={!step}
        onPress={step}
        style={{
          width: TOUCH,
          height: TOUCH,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: step ? 1 : 0.4,
        }}
      >
        <View
          style={{
            width: STEP,
            height: STEP,
            borderRadius: radius.pill,
            backgroundColor: colors.surfaceHover,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon} size={18} color={colors.foreground} />
        </View>
      </Pressable>
    )
  }
  return (
    <TileBox size={data.size}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(data.title, value, data.line, data.statusWord)}
        onLongPress={onLongPress}
        {...openerActions(onLongPress, openLabel)}
        onPress={onLongPress}
        disabled={!onLongPress}
        style={{ flex: 1, padding: spacing.lg }}
      >
        <TitleRow title={data.title} state={data} />
      </Pressable>
      <View
        style={{
          position: 'absolute',
          top: ringTop,
          left: 0,
          right: 0,
          alignItems: 'center',
          pointerEvents: 'none',
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        <Svg width={RING} height={RING}>
          <Path
            d={track}
            stroke={colors.surfaceHover}
            strokeWidth={STROKE}
            strokeLinecap="round"
            fill="none"
          />
          {filled === null ? null : (
            <Path
              d={filled}
              stroke={color}
              strokeWidth={STROKE}
              strokeLinecap="round"
              fill="none"
            />
          )}
        </Svg>
        <View style={{ position: 'absolute', top: 42, left: 0, right: 0, alignItems: 'center' }}>
          {value === null ? null : (
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={RING_TEXT_SCALE}
              style={{
                color: colors.foreground,
                fontSize: typography.size.xxxl,
                fontWeight: typography.weight.bold,
              }}
            >
              {value}
            </Text>
          )}
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={RING_TEXT_SCALE}
            style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
          >
            {data.line}
          </Text>
        </View>
      </View>
      <View
        style={{
          position: 'absolute',
          // Across the gap of the ring, wherever the title leaves it.
          top: ringTop + BUTTONS_DOWN + (Math.min(fontScale, RING_TEXT_SCALE) - 1) * RING_WORDS,
          left: 0,
          right: 0,
          flexDirection: 'row',
          justifyContent: 'center',
          gap: spacing.md,
          pointerEvents: 'box-none',
        }}
      >
        {button(-1, data.downLabel, 'minus')}
        {button(1, data.upLabel, 'plus')}
      </View>
    </TileBox>
  )
}
