/** A tall bar with its buttons beside it: the brightness of a light, how far a cover is, a speed. */
import {
  type DetailControl,
  type DeviceTile,
  TILE_SECONDARY_UNIT,
  TILE_SECONDARY_VALUE_ACTION,
} from '@dominevo/types'
import {
  cn,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  ValueBar,
} from '@dominevo/ui-library'
import { Palette, RotateCcw, RotateCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { movesByNumber } from '../../detail/detail-asks'
import { pressesOf, secondaryOf, stepperOf } from '../../model/large-form'
import { withUnit } from '../../model/tenths'
import type { TileCommands } from '../use-tile-commands'
import { litFill, PAD, Pad } from './Pad'
import { padCount, TilePads } from './TilePads'
import { useLargeDetail } from './use-large-detail'

/** The fill of what has no colour of its own to show. */
export const NEUTRAL = 'bg-neutral-fill text-neutral-on'
/** More steps than this are drawn as one bar: each must be large enough to press. */
const MOST_SEGMENTS = 6

export interface LargeProps {
  readonly tile: DeviceTile
  /** The one the widget names. */
  readonly deviceId: number
  readonly commands: TileCommands
}

/** As many as fit under each other, 44 px each. */
const MOST_IN_COLUMN = 4

interface BarRowProps {
  /** How many buttons stand beside the bar. */
  readonly buttons: number
  readonly bar: ReactNode
  readonly children: ReactNode
}

function BarRow({ buttons, bar, children }: BarRowProps): ReactNode {
  return (
    <div className="flex h-full gap-2">
      <div className="min-w-0 flex-1">{bar}</div>
      <div
        className={cn(
          'gap-2',
          buttons > MOST_IN_COLUMN ? 'grid w-25 auto-rows-fr grid-cols-2' : 'flex w-11.5 flex-col',
        )}
      >
        {children}
      </div>
    </div>
  )
}

const usePercent = (): ((value: number) => string) => {
  const { language } = useTranslation().i18n
  return (value) => withUnit(value, TILE_SECONDARY_UNIT, language)
}

export function ColourMenu({ colours, commands }: ColourMenuProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.large.colour')
  return (
    // The wrapper of the menu is no taller than its button: here it fills its half.
    <div className="grid min-h-0 flex-1 *:grid">
      <Dropdown>
        <DropdownTrigger
          aria-label={label}
          title={label}
          disabled={commands.blocked}
          className={cn(PAD, 'bg-surface-hover text-foreground hover:bg-border')}
        >
          <Palette className="size-4.5" aria-hidden />
        </DropdownTrigger>
        <DropdownContent align="end">
          {colours.map(({ id, label: words }) => (
            <DropdownItem
              key={id}
              onClick={() =>
                void commands.ask({ command: { via: 'control', control: id }, label: words.text })
              }
            >
              {words.text}
            </DropdownItem>
          ))}
        </DropdownContent>
      </Dropdown>
    </div>
  )
}

interface ColourMenuProps {
  readonly colours: readonly Extract<DetailControl, { readonly kind: 'action' }>[]
  readonly commands: TileCommands
}

export interface BarProps extends Pick<LargeProps, 'tile' | 'commands'> {
  readonly orientation: 'vertical' | 'horizontal'
}

/** Upright a bar takes the height it is given; lying down it is told to. */
const FULL = 'h-full'

/** The colours a light can be given. */
export const useColours = (tile: DeviceTile, deviceId: number): ColourMenuProps['colours'] =>
  useLargeDetail(tile, deviceId)
    .ofRow('color')
    .filter((one) => one.kind === 'action')

export function LevelSetter({ tile, commands, orientation }: BarProps): ReactNode {
  const percent = usePercent()
  const { t } = useTranslation()
  const level = stepperOf(tile, 'level')
  const label = t('dashboards.large.level')
  if (!level) return null
  return (
    <ValueBar
      ariaLabel={label}
      orientation={orientation}
      // A stepper moves by tens: the value beside it is exact.
      value={(secondaryOf(tile, 'level') ?? level).value}
      min={0}
      max={100}
      step={1}
      valueText={percent}
      handle
      className={FULL}
      fillClassName={litFill(tile) ?? NEUTRAL}
      disabled={!commands.connected}
      onCommit={(value) =>
        commands.ask({
          command: { via: 'run', action: TILE_SECONDARY_VALUE_ACTION.level },
          label,
          value,
        })
      }
    />
  )
}

export function LevelControl({ tile, deviceId, commands }: LargeProps): ReactNode {
  const colours = useColours(tile, deviceId)
  if (!stepperOf(tile, 'level')) return null
  return (
    <BarRow
      buttons={padCount(tile) + (colours.length > 0 ? 1 : 0)}
      bar={<LevelSetter tile={tile} commands={commands} orientation="vertical" />}
    >
      <TilePads tile={tile} commands={commands} />
      {colours.length > 0 && <ColourMenu colours={colours} commands={commands} />}
    </BarRow>
  )
}

/**
 * Upright it hangs from the top, like what it stands for: the more open, the less of it is drawn.
 * Lying down it is how far open.
 */
export function PositionBar({ tile, commands, orientation }: BarProps): ReactNode {
  const percent = usePercent()
  const { t } = useTranslation()
  const position = secondaryOf(tile, 'position')
  const label = t('dashboards.large.position')
  if (!position) return null
  return (
    <ValueBar
      ariaLabel={label}
      orientation={orientation}
      fillFrom={orientation === 'vertical' ? 'end' : 'start'}
      value={position.value}
      min={0}
      max={100}
      step={1}
      valueText={percent}
      handle
      className={FULL}
      fillClassName={NEUTRAL}
      disabled={!commands.connected}
      // A garage, a gate and a motorised door move by their buttons only, which ask first.
      // So does what this person may only look at.
      readOnly={!movesByNumber(tile) || pressesOf(tile).length === 0}
      onCommit={(value) =>
        commands.ask({
          command: { via: 'run', action: TILE_SECONDARY_VALUE_ACTION.position },
          label,
          value,
        })
      }
    />
  )
}

export function PositionControl({ tile, commands }: LargeProps): ReactNode {
  if (!secondaryOf(tile, 'position')) return null
  return (
    <BarRow
      buttons={padCount(tile)}
      bar={<PositionBar tile={tile} commands={commands} orientation="vertical" />}
    >
      {/* Up and down are directions: neither is the state. */}
      <TilePads tile={{ ...tile, lit: false }} commands={commands} />
    </BarRow>
  )
}

/** The steps of a fan, when they are few enough to press; `undefined` = one bar. */
export function segmentsOf(step: number | undefined): number | undefined {
  if (step === undefined || step <= 0) return undefined
  const count = Math.round(100 / step)
  return count >= 2 && count <= MOST_SEGMENTS ? count : undefined
}

export function SpeedBar(props: BarProps & Pick<LargeProps, 'deviceId'>): ReactNode {
  const { tile, deviceId, commands, orientation } = props
  const percent = usePercent()
  const { t } = useTranslation()
  const slider = useLargeDetail(tile, deviceId).find('slider', 'fan.speed')
  const speed = stepperOf(tile, 'speed')
  const label = slider?.label.text ?? t('dashboards.large.speed')
  if (!speed) return null
  const segments = segmentsOf(slider?.step)
  return (
    <ValueBar
      ariaLabel={label}
      orientation={orientation}
      value={(secondaryOf(tile, 'speed') ?? speed).value}
      min={0}
      max={100}
      step={segments === undefined ? (slider?.step ?? 1) : 100 / segments}
      {...(segments !== undefined && { segments })}
      valueText={percent}
      handle
      className={FULL}
      fillClassName={litFill(tile) ?? NEUTRAL}
      disabled={!commands.connected}
      onCommit={(value) =>
        commands.ask({
          command: { via: 'run', action: TILE_SECONDARY_VALUE_ACTION.speed },
          label,
          value,
        })
      }
    />
  )
}

type DirectionPicker = Extract<DetailControl, { readonly kind: 'picker' }>

export interface Direction {
  readonly picker: DirectionPicker
  /** The way it does not turn now. */
  readonly other: DirectionPicker['options'][number]
}

/** `null` for a fan that turns one way only. */
export function useDirection(tile: DeviceTile, deviceId: number): Direction | null {
  const picker = useLargeDetail(tile, deviceId).find('picker', 'fan.direction')
  const other = picker?.options.find(({ value }) => value !== picker.current)
  return picker && other ? { picker, other } : null
}

export interface DirectionPadProps {
  readonly direction: Direction
  readonly commands: TileCommands
}

export function DirectionPad({ direction, commands }: DirectionPadProps): ReactNode {
  const { picker, other } = direction
  const label = picker.label.text
  return (
    <Pad
      icon={picker.current === picker.options[0]?.value ? RotateCw : RotateCcw}
      label={label}
      className="min-h-0 flex-1"
      disabled={commands.blocked}
      onPress={() =>
        void commands.ask({
          command: { via: 'control', control: picker.id },
          label,
          value: other.value,
        })
      }
    />
  )
}

export function SpeedControl({ tile, deviceId, commands }: LargeProps): ReactNode {
  const direction = useDirection(tile, deviceId)
  if (!stepperOf(tile, 'speed')) return null
  return (
    <BarRow
      buttons={padCount(tile) + (direction ? 1 : 0)}
      bar={<SpeedBar tile={tile} deviceId={deviceId} commands={commands} orientation="vertical" />}
    >
      <TilePads tile={tile} commands={commands} />
      {direction && <DirectionPad direction={direction} commands={commands} />}
    </BarRow>
  )
}
