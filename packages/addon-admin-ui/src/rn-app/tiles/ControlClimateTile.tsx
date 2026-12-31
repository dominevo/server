/**
 * A thermostat with its commands on its tile: its target between a step down and a step up, the dial
 * where there is room, its modes four cells wide.
 */
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Path, Svg } from 'react-native-svg'
import { arcBetween, arcTo, pointAt } from './arc'
import { type ControlTileData, type Face, Head, NameRow, STRIP, TileButton } from './ControlTile'
import { useTileLook } from './look'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions } from './types'

export interface ControlClimateData extends Omit<ControlTileData, 'buttons' | 'bar'> {
  /** The temperature it moves towards, written. */
  readonly target: string
  /** The temperature of the room, written; `''` = none. */
  readonly now: string
  /** Both as numbers, and the range the ring stands for. */
  readonly current: number | null
  readonly goal: number | null
  readonly min: number
  readonly max: number
  readonly down: Face
  readonly up: Face
  /** A button for each mode; none where they are too many or too few cells. */
  readonly modes: readonly Face[]
  /** The mode it is in as one button that opens them all. */
  readonly mode: Face | null
}

interface ControlClimateProps extends Pick<TileActions, 'onPress' | 'onLongPress' | 'openLabel'> {
  readonly data: ControlClimateData
  readonly onButton?: (id: string) => void
}

const GAP = 8
const STEP_ROW = 46
const COLUMN = 46
const MODES_IN_GRID = 2

/** The dial of each form, by the room that form leaves it. */
const RING = { beside: 92, tall: 140, wide: 112, grid: 128 } as const

const shareOf = (value: number, { min, max }: ControlClimateData): number =>
  max <= min ? 0 : (value - min) / (max - min)

function Dial({ data, side }: { readonly data: ControlClimateData; readonly side: number }) {
  const { colors, typography } = useTileLook()
  const stroke = Math.round(side / 12)
  const knob = stroke * 1.5
  const center = side / 2
  const ring = (side - knob) / 2
  const color =
    data.tone === 'heat'
      ? colors.heat
      : data.tone === 'info'
        ? colors.info
        : colors.foregroundSubtle
  const goal = data.goal === null ? null : shareOf(data.goal, data)
  const current = data.current === null ? goal : shareOf(data.current, data)
  const between = goal === null || current === null ? null : arcBetween(current, goal, center, ring)
  const at = goal === null ? null : pointAt(Math.min(1, Math.max(0, goal)), center, ring)
  return (
    <View style={{ width: side, height: side }}>
      <Svg width={side} height={side}>
        <Path
          d={arcTo(1, center, ring) ?? ''}
          stroke={colors.surfaceHover}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
        />
        {between === null ? null : (
          <Path d={between} stroke={color} strokeWidth={stroke} strokeLinecap="round" fill="none" />
        )}
        {at === null ? null : (
          <Path
            d={`M ${at} l 0.01 0`}
            stroke={colors.foreground}
            strokeWidth={knob}
            strokeLinecap="round"
            fill="none"
          />
        )}
      </Svg>
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
          style={{
            color: colors.foreground,
            fontSize: side > RING.beside ? typography.size.xxl : typography.size.xl,
            fontWeight: typography.weight.bold,
          }}
        >
          {data.target}
        </Text>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
          style={{ color: colors.foregroundMuted, fontSize: typography.size.xs }}
        >
          {data.now}
        </Text>
      </View>
    </View>
  )
}

/** The dial opens what is behind the tile, as the head does. */
function Ring(props: ControlClimateProps & { readonly side: number }): ReactElement {
  const { data, onLongPress, side } = props
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={labelOf(data.name, data.target, data.now, data.statusWord)}
      onPress={onLongPress}
      onLongPress={onLongPress}
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
    >
      <Dial data={data} side={side} />
    </Pressable>
  )
}

const Steps = (props: ControlClimateProps): ReactElement => (
  <View style={{ height: STEP_ROW, flexDirection: 'row', gap: GAP }}>
    <TileButton {...props} press={props.data.down} />
    <TileButton {...props} press={props.data.up} />
  </View>
)

/** One button for the mode it is in: a press opens them all, and commands nothing. */
function ModeButton(props: ControlClimateProps): ReactElement | null {
  const { data, onLongPress } = props
  if (data.mode === null) return null
  const open = onLongPress && (() => onLongPress())
  return <TileButton {...props} onButton={open} press={data.mode} />
}

function Row(props: ControlClimateProps): ReactElement {
  const { data } = props
  const { colors, typography } = useTileLook()
  // The name row says the temperature of the room; the target stands between the steps.
  const named = { ...headOf(data), value: data.now }
  return (
    <View style={STRIP}>
      <NameRow {...props} data={named} />
      <View style={{ flex: 1, flexDirection: 'row', gap: GAP }}>
        <View style={{ width: COLUMN }}>
          <TileButton {...props} press={data.down} />
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text
            numberOfLines={1}
            style={{
              color: colors.foreground,
              fontSize: typography.size.xl,
              fontWeight: typography.weight.bold,
            }}
          >
            {data.target}
          </Text>
        </View>
        <View style={{ width: COLUMN }}>
          <TileButton {...props} press={data.up} />
        </View>
        {data.mode === null ? null : (
          <View style={{ flex: 1 }}>
            <ModeButton {...props} />
          </View>
        )}
      </View>
    </View>
  )
}

function Narrow(props: ControlClimateProps): ReactElement {
  const { data } = props
  const { spacing } = useTileLook()
  return (
    <View style={{ flex: 1, padding: spacing.lg, gap: spacing.lg }}>
      <Head {...props} data={headOf(data)} />
      {data.size.h === 2 ? (
        <View style={{ flex: 1, flexDirection: 'row', gap: GAP }}>
          <Ring {...props} side={RING.beside} />
          <View style={{ width: COLUMN, gap: GAP }}>
            <TileButton {...props} press={data.up} />
            <TileButton {...props} press={data.down} />
          </View>
        </View>
      ) : (
        <>
          <Ring {...props} side={RING.tall} />
          <Steps {...props} />
        </>
      )}
    </View>
  )
}

const rowsOf = (faces: readonly Face[]): readonly (readonly Face[])[] =>
  Array.from({ length: Math.ceil(faces.length / MODES_IN_GRID) }, (_, row) =>
    faces.slice(row * MODES_IN_GRID, (row + 1) * MODES_IN_GRID),
  )

function Wide(props: ControlClimateProps): ReactElement {
  const { data } = props
  const { spacing } = useTileLook()
  const tall = data.size.h > 2
  const modes = (faces: readonly Face[]): ReactElement => (
    <View key={faces[0]?.id} style={{ flex: 1, flexDirection: 'row', gap: GAP }}>
      {faces.map((face) => (
        <TileButton key={face.id} {...props} press={face} />
      ))}
    </View>
  )
  const choices =
    data.modes.length > 0 ? (
      (tall ? rowsOf(data.modes) : [data.modes]).map(modes)
    ) : (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <ModeButton {...props} />
      </View>
    )
  const head = <Head {...props} data={headOf(data)} />
  return (
    <View style={{ flex: 1, flexDirection: 'row', padding: spacing.lg, gap: spacing.lg }}>
      <View style={{ flex: tall ? 1 : 5, minWidth: 0, gap: GAP }}>
        {head}
        {tall ? <Ring {...props} side={RING.grid} /> : choices}
        {tall ? null : <Steps {...props} />}
      </View>
      <View style={{ flex: tall ? 1 : 3, minWidth: 0, gap: GAP }}>
        {tall ? choices : <Ring {...props} side={RING.wide} />}
        {tall ? <Steps {...props} /> : null}
      </View>
    </View>
  )
}

/** The head says the state in words; the temperatures are on the dial. */
const headOf = (data: ControlClimateData) => ({ ...data, buttons: [], bar: null })

export function ControlClimateTile(props: ControlClimateProps): ReactElement {
  const { data } = props
  const Form = data.size.h === 1 ? Row : data.size.w < 4 ? Narrow : Wide
  return (
    <TileBox size={data.size}>
      <View style={{ flex: 1, opacity: data.stale === true ? 0.55 : 1 }}>
        <Form {...props} />
      </View>
    </TileBox>
  )
}
