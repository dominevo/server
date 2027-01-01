/**
 * A device with its commands on its tile: one cell is a button; one row is the name and the state over
 * the controls; two rows or more are a header over a bar and its buttons. A press beside the controls
 * and a long press do what they do on any tile.
 */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { Press } from '../commands/offered'
import { useKitValueDrag } from '../kit-parts'
import { IconCircle } from './IconCircle'
import { toneLook, useTileLook } from './look'
import { openerActions, StatusMark } from './parts'
import { commandOf, labelOf, mayCommand, toneOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileData, TileTone } from './types'

/** The sizes of the approved drawing: a row of 82 keeps its buttons 40 high. */
const PADDING = 10
const GAP = 6
const BUTTON_GAP = 8
const LABEL = 16
const LEAST = 40
const COLUMN = 46
const HEAD_ICON = 36
const GLYPH = 18
const POWER_GLYPH = 28
const HANDLE = 4
const HANDLE_LONG = 26
const HANDLE_IN = 7

export interface ControlBar {
  /** From 0 to 100; `null` = unknown: nothing is filled. */
  readonly value: number | null
  /** The end the fill grows from; a fill from the top is what is left closed. */
  readonly from: 'left' | 'bottom' | 'top'
  readonly tone: TileTone
  /** It only shows: the device moves by its buttons. */
  readonly fixed: boolean
}

/** One button as it is drawn. */
export interface Face {
  readonly id: string
  /** `''`: the word alone says it. */
  readonly icon: string
  readonly label: string
  /** It takes the colour of what is on. */
  readonly main: boolean
  readonly on: boolean
  /** Its label is written on it, beside the picture or under it. */
  readonly word?: 'beside' | 'under'
  /** What is already so: drawn whole, and a press asks nothing. */
  readonly held?: boolean
}

export interface ControlTileData extends TileData {
  /** The state in the fewest words. */
  readonly value: string
  /** Each with what it asks of the tile's device; one that stands for several devices has none. */
  readonly buttons: readonly (Omit<Press, 'ask'> &
    Partial<Pick<Press, 'ask'>> &
    Pick<Face, 'word'>)[]
  readonly bar: ControlBar | null
  /** What one cell draws; absent: the power. */
  readonly cell?: { readonly icon: string; readonly word: string }
  /** The buttons stand beside the bar also where it lies. */
  readonly beside?: boolean
  /** A player: the bar is its volume, after its buttons, behind this picture where there is one. */
  readonly volume?: { readonly icon?: string }
}

interface ControlTileProps extends TileActions {
  readonly data: ControlTileData
  readonly onButton?: (id: string) => void
  /** The value the finger left the bar at. */
  readonly onSet?: (value: number) => void
}

/** The colour of what is on, whole, and what is drawn over it: a tinted tone is solid here. */
const solidOf = (colors: Parameters<typeof toneLook>[0], tone: TileTone) => {
  const { fill, ink, strength } = toneLook(colors, tone)
  return { fill, ink: strength === 1 ? ink : colors.backgroundElevated }
}

export interface PartProps extends Omit<ControlTileProps, 'data' | 'onAsk' | 'onRetry'> {
  readonly data: ControlTileData
}

type ButtonProps = Pick<PartProps, 'onButton' | 'onLongPress' | 'openLabel'> & {
  readonly data: TileData
  readonly press: Face
}

export function TileButton({ press, ...props }: ButtonProps): ReactElement {
  const { data, onButton, onLongPress, openLabel } = props
  const { colors, radius, spacing, typography } = useTileLook()
  const run = press.held
    ? undefined
    : commandOf(data, undefined, { kind: 'press' }, onButton && (() => onButton(press.id)))
  const look =
    press.main && data.tone !== 'neutral'
      ? solidOf(colors, data.tone)
      : {
          fill: press.held ? colors.neutralFill : colors.surfaceHover,
          ink: colors.foreground,
        }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={press.label}
      accessibilityState={{ disabled: !run && !press.held, selected: press.on }}
      onPress={run}
      onLongPress={onLongPress}
      {...openerActions(onLongPress, openLabel)}
      style={{
        flex: 1,
        minWidth: LEAST,
        minHeight: LEAST,
        borderRadius: radius.lg,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: press.word === 'beside' ? 'row' : 'column',
        gap: press.word === 'under' ? spacing.xs : GAP,
        paddingHorizontal: press.word === undefined ? 0 : spacing.xs,
        opacity: run || press.held ? 1 : 0.5,
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: look.fill,
        }}
      />
      {press.icon === '' ? null : (
        <View>
          <Icon name={press.icon} size={GLYPH} color={look.ink} />
        </View>
      )}
      {press.word === undefined && press.icon !== '' ? null : (
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: look.ink,
            fontSize: typography.size.sm,
            fontWeight: typography.weight.bold,
          }}
        >
          {press.label}
        </Text>
      )}
    </Pressable>
  )
}

function Bar({ bar, ...props }: PartProps & { readonly bar: ControlBar }): ReactElement {
  const { data, onSet, onLongPress, openLabel } = props
  const { colors, radius } = useTileLook()
  const settable = !bar.fixed && bar.value !== null && mayCommand(data) && !!onSet
  const drag = useKitValueDrag({
    value: bar.value,
    min: 0,
    max: 100,
    step: 1,
    axis: bar.from === 'left' ? 'x' : 'y',
    label: data.name,
    valueText: data.value,
    disabled: !settable,
    onCommit: (next) => onSet?.(next),
  })
  const hold = onLongPress
    ? () => {
        drag.cancel()
        onLongPress()
      }
    : undefined
  const shown = settable ? drag.shown : bar.value
  const part = shown === null ? null : Math.min(100, Math.max(0, shown))
  const filled = part === null ? null : bar.from === 'top' ? 100 - part : part
  const size = `${filled ?? 0}%` as const
  const lit = bar.tone !== 'neutral'
  const look = solidOf(colors, bar.tone)
  const flat = bar.from === 'left'
  return (
    <View {...(settable ? drag.bind(BAR) : { style: BAR })} testID="control-bar">
      <Pressable
        accessible={!settable}
        accessibilityRole="button"
        accessibilityLabel={labelOf(data.name, data.value, data.statusWord)}
        onLongPress={hold}
        {...openerActions(hold, openLabel)}
        style={{
          flex: 1,
          borderRadius: radius.lg,
          overflow: 'hidden',
          backgroundColor: colors.surfaceHover,
        }}
      >
        {filled === null || filled === 0 ? null : (
          <View
            style={{
              position: 'absolute',
              left: 0,
              ...(flat
                ? { top: 0, bottom: 0, width: size }
                : { right: 0, height: size, ...(bar.from === 'top' ? { top: 0 } : { bottom: 0 }) }),
              borderRadius: radius.lg,
              backgroundColor: lit ? look.fill : colors.neutralFill,
              alignItems: flat ? 'flex-end' : 'center',
              justifyContent: flat ? 'center' : bar.from === 'top' ? 'flex-end' : 'flex-start',
              padding: HANDLE_IN,
              pointerEvents: 'none',
            }}
          >
            <View
              style={{
                width: flat ? HANDLE : HANDLE_LONG,
                height: flat ? HANDLE_LONG : HANDLE,
                borderRadius: radius.pill,
                backgroundColor: lit ? look.ink : colors.foreground,
                opacity: 0.75,
              }}
            />
          </View>
        )}
      </Pressable>
    </View>
  )
}

const BAR = { flex: 1, minWidth: 0 } as const

/** What opens and presses beside the controls, as any tile does. */
const whole = ({ data, onPress, onLongPress, openLabel }: PartProps) => {
  const press = commandOf(data, undefined, { kind: 'press' }, onPress)
  return {
    accessibilityRole: 'button' as const,
    accessibilityLabel: labelOf(data.name, data.line, data.statusWord),
    accessibilityState: { disabled: !press && !onLongPress },
    onPress: press,
    onLongPress,
    ...openerActions(onLongPress, openLabel),
  }
}

function Cell(props: PartProps): ReactElement {
  const { data, onPress, onLongPress, openLabel } = props
  const { colors, typography } = useTileLook()
  const press = commandOf(data, undefined, { kind: 'press' }, onPress)
  const main = data.buttons[0]
  const lit = data.tone !== 'neutral'
  const look = solidOf(colors, toneOf(data, data.tone))
  const ink = lit ? look.ink : colors.foreground
  return (
    <TileBox size={data.size} wash={lit ? { fill: look.fill, strength: 1 } : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(
          main ? `${data.name}: ${main.label}` : data.name,
          data.statusWord,
        )}
        accessibilityState={{ disabled: !press }}
        onPress={press}
        onLongPress={onLongPress}
        {...openerActions(onLongPress, openLabel)}
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: GAP }}
      >
        <View>
          <Icon name={data.cell?.icon ?? 'power'} size={POWER_GLYPH} color={ink} />
        </View>
        <Text
          numberOfLines={1}
          style={{ color: ink, fontSize: typography.size.sm, fontWeight: typography.weight.bold }}
        >
          {data.cell?.word ?? data.value}
        </Text>
      </Pressable>
      <View style={{ position: 'absolute', top: PADDING, right: PADDING, pointerEvents: 'none' }}>
        <StatusMark state={data} />
      </View>
    </TileBox>
  )
}

/**
 * The name and the state over the controls of one row: a press beside them opens what is behind. What
 * is pressed reaches the edges of the tile and the controls under it, without moving either.
 */
export function NameRow(props: PartProps): ReactElement {
  const { data } = props
  const { colors, typography } = useTileLook()
  return (
    <Pressable
      {...whole(props)}
      style={{
        height: PADDING + LABEL + GAP,
        marginTop: -PADDING,
        marginBottom: -GAP,
        marginHorizontal: -PADDING,
        paddingTop: PADDING,
        paddingBottom: GAP,
        paddingHorizontal: PADDING,
        flexDirection: 'row',
        alignItems: 'center',
        gap: GAP,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.foreground,
          fontSize: typography.size.md,
          fontWeight: typography.weight.bold,
        }}
      >
        {data.name}
      </Text>
      <Text
        numberOfLines={1}
        style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
      >
        {data.value}
      </Text>
      <StatusMark state={data} />
    </Pressable>
  )
}

export const STRIP = { flex: 1, padding: PADDING, gap: GAP } as const

/** What says that the bar after it is the volume. */
function VolumeMark({ icon }: { readonly icon: string }): ReactElement {
  const { colors } = useTileLook()
  return (
    <View style={{ justifyContent: 'center' }}>
      <Icon name={icon} size={GLYPH} color={colors.foregroundMuted} />
    </View>
  )
}

const buttonsOf = (props: PartProps): readonly ReactElement[] =>
  props.data.buttons.map((press) => <TileButton key={press.id} {...props} press={press} />)

function Strip(props: PartProps): ReactElement {
  const { data } = props
  const [power] = data.buttons
  const { bar, volume } = data
  // A light and a fan: power and its bar; a blind: its buttons, and the bar beside them where it fits.
  const beside = !volume && bar !== null && data.buttons.length === 1
  return (
    <View style={STRIP}>
      <NameRow {...props} />
      <View style={{ flex: 1, flexDirection: 'row', gap: BUTTON_GAP }}>
        {beside && power ? (
          <View style={{ width: COLUMN }}>
            <TileButton {...props} press={power} />
          </View>
        ) : data.buttons.length === 0 ? null : (
          <View style={{ flex: 1, flexDirection: 'row', gap: BUTTON_GAP }}>{buttonsOf(props)}</View>
        )}
        {volume?.icon === undefined || bar === null ? null : <VolumeMark icon={volume.icon} />}
        {bar === null ? null : <Bar {...props} bar={bar} />}
      </View>
    </View>
  )
}

/** The icon of the device, its name and its state: a press on them opens what is behind. */
export function Head(props: PartProps): ReactElement {
  const { data } = props
  const { colors, typography } = useTileLook()
  return (
    <Pressable
      {...whole(props)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: PADDING }}
    >
      <IconCircle icon={data.icon} tone={toneOf(data, data.tone)} side={HEAD_ICON} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: colors.foreground,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {data.name}
        </Text>
        <Text
          numberOfLines={1}
          style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
        >
          {data.line}
        </Text>
      </View>
      <StatusMark state={data} />
    </Pressable>
  )
}

/** The buttons of a player over its volume. */
function PlayerBlock(props: PartProps): ReactElement {
  const { data } = props
  const { spacing } = useTileLook()
  const { bar, volume } = data
  return (
    <View style={{ flex: 1, padding: spacing.lg, gap: spacing.lg }}>
      <Head {...props} />
      <View style={{ flex: 1, flexDirection: 'row', gap: BUTTON_GAP }}>{buttonsOf(props)}</View>
      {bar === null ? null : (
        <View style={{ flex: 1, flexDirection: 'row', gap: BUTTON_GAP }}>
          {volume?.icon === undefined ? null : <VolumeMark icon={volume.icon} />}
          <Bar {...props} bar={bar} />
        </View>
      )}
    </View>
  )
}

function Block(props: PartProps): ReactElement {
  const { data } = props
  const { spacing } = useTileLook()
  const { bar, buttons } = data
  // A blind four cells wide: its bar lies over its buttons. Else the buttons stand beside the bar.
  const stacked = bar?.from === 'left' && buttons.length > 1 && data.beside !== true
  const column = bar !== null && !stacked
  return (
    <View style={{ flex: 1, padding: spacing.lg, gap: spacing.lg }}>
      <Head {...props} />
      <View style={{ flex: 1, flexDirection: column ? 'row' : 'column', gap: BUTTON_GAP }}>
        {bar === null ? null : <Bar {...props} bar={bar} />}
        <View
          style={{
            gap: BUTTON_GAP,
            ...(column ? { width: COLUMN } : { flex: 1, flexDirection: 'row' }),
          }}
        >
          {buttonsOf(props)}
        </View>
      </View>
    </View>
  )
}

export function ControlTile(props: ControlTileProps): ReactElement {
  const { data } = props
  if (data.size.w === 1) return <Cell {...props} />
  const Form = data.size.h === 1 ? Strip : data.volume ? PlayerBlock : Block
  return (
    <TileBox size={data.size}>
      <View style={{ flex: 1, opacity: data.stale === true ? 0.55 : 1 }}>
        <Form {...props} />
      </View>
    </TileBox>
  )
}
