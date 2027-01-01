/**
 * A level as the fill of its tile: a light, a blind, the steps of a fan, a volume, a battery. The
 * finger is the kit's: a movement along the tile drags and one across it scrolls, and the value leaves
 * once, at the release.
 */
import type { ReactElement } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { useKitValueDrag } from '../kit-parts'
import { FitName, isOneWord } from './FitName'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { nameLinesIn } from './name-lines'
import { hasTrail, openerActions, Trailing } from './parts'
import { commandOf, knownOf, labelOf, mayCommand, toneOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileData } from './types'

const ICON = 40
const BAR = 5
const DRAGGED = { flex: 1, height: '100%' } as const

export interface SliderTileData extends TileData {
  /** `null` = unknown: nothing is filled. */
  readonly value: number | null
  readonly min: number
  readonly max: number
  readonly step: number
  /** The line while the finger moves, with `{value}` where the number goes. */
  readonly dragLine: string
  /** A level that asks to be seen: the fill takes this colour instead of the tile's own. */
  readonly alert?: 'success' | 'warning' | 'danger'
  readonly retryLabel?: string
}

interface SliderTileProps extends TileActions {
  readonly data: SliderTileData
  /** The value the finger left the tile at. */
  readonly onSet?: (value: number) => void
  /** The press only opens: it commands nothing, so it stays where nothing may be commanded. */
  readonly opens?: boolean
}

export function SliderTile(props: SliderTileProps): ReactElement {
  const { data, onSet, onPress, onLongPress, onAsk, onRetry, openLabel, opens } = props
  const { colors, mode, spacing, typography, tileRadius } = useTileLook()
  const { fontScale } = useWindowDimensions()
  const nameLines = nameLinesIn(data.size, fontScale, {
    name: typography.size.lg,
    under: typography.size.sm,
    gap: spacing.lg,
  })
  const nameStyle = {
    color: colors.foreground,
    fontSize: typography.size.lg,
    fontWeight: typography.weight.bold,
  }
  const value = knownOf(data, data.value)
  const settable =
    value !== null && data.asks !== true && data.status === 'ok' && mayCommand(data) && !!onSet
  const press = opens === true ? onPress : commandOf(data, onAsk, { kind: 'press' }, onPress)
  const drag = useKitValueDrag({
    value,
    min: data.min,
    max: data.max,
    step: data.step,
    label: data.name,
    valueText: data.line,
    disabled: !settable,
    onCommit: (next) => onSet?.(next),
    onActivate: press,
  })
  const line =
    drag.dragging && drag.shown !== null
      ? data.dragLine.replace('{value}', String(drag.shown))
      : data.line
  const span = data.max - data.min
  const shown = settable ? drag.shown : value
  const part =
    shown === null || span <= 0 ? null : Math.min(1, Math.max(0, (shown - data.min) / span))
  const width = part === null ? null : (`${part * 100}%` as const)
  const cool = data.alert === undefined && data.tone === 'info'
  const color = data.alert ? colors[data.alert] : cool ? colors.info : colors.primaryFill
  const strength = data.alert || cool ? 0.28 : mode === 'light' ? 0.45 : 0.4
  const hold = onLongPress
    ? () => {
        drag.cancel()
        onLongPress()
      }
    : undefined
  const body = (
    <Pressable
      // Where the box is dragged it is the one element a screen reader meets.
      accessible={!settable}
      accessibilityRole="button"
      accessibilityLabel={labelOf(data.name, data.line, data.statusWord)}
      accessibilityState={{ disabled: !press && !hold }}
      onPress={press}
      onLongPress={hold}
      {...openerActions(hold, openLabel)}
      style={{
        flex: 1,
        height: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.lg,
        paddingHorizontal: spacing.lg,
      }}
    >
      <IconCircle icon={data.icon} tone={toneOf(data, data.tone)} side={ICON} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {isOneWord(data.name) ? (
          <FitName name={data.name} style={nameStyle} />
        ) : (
          <Text numberOfLines={nameLines} style={nameStyle}>
            {data.name}
          </Text>
        )}
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: typography.size.sm }}>
          {line}
        </Text>
      </View>
    </Pressable>
  )
  const troubled = hasTrail(data)
  return (
    <TileBox size={data.size}>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        {width === null ? null : (
          <View
            testID="tile-fill"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width,
              // A round end: a straight one inside the round tile looks cut just under full.
              borderRadius: tileRadius,
              overflow: 'hidden',
              pointerEvents: 'none',
            }}
          >
            <View
              testID="tile-fill-colour"
              style={{ flex: 1, backgroundColor: color, opacity: strength, pointerEvents: 'none' }}
            />
            <View
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: BAR,
                backgroundColor: color,
              }}
            />
          </View>
        )}
        {/* The dragged box holds the tile's own press only: retry is beside it, never inside. */}
        <View {...(settable ? drag.bind(DRAGGED) : { style: DRAGGED })} testID="tile-slide">
          {body}
        </View>
        {troubled ? (
          <View style={{ paddingRight: spacing.lg }}>
            <Trailing state={data} retryLabel={data.retryLabel} onRetry={onRetry} onAsk={onAsk} />
          </View>
        ) : null}
      </View>
    </TileBox>
  )
}
