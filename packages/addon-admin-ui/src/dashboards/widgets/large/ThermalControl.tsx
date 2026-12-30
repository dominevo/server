/**
 * A thermostat: grey, with only the stretch between the temperature there is and the one wanted in
 * the colour of the mode. The dial is a drawing: two buttons change it, a finger on it scrolls.
 */
import type { DeviceTile, TileThermal } from '@dominevo/types'
import {
  cn,
  Dial,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
} from '@dominevo/ui-library'
import { Check, ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type ChoicePart,
  choiceOf,
  pressesOf,
  type StepperPart,
  stepperOf,
} from '../../model/large-form'
import type { GridSize } from '../../model/layout'
import { withUnit } from '../../model/tenths'
import { toneClass, useIcon } from '../TileFrame'
import { type TileCommands, useSteppedValue } from '../use-tile-commands'
import type { LargeProps } from './BarControls'
import { commandIcons } from './command-icons'
import { PAD, Pad, type PadProps } from './Pad'
import { TilePads } from './TilePads'

/** More modes than this are a list: an icon each would be too small to press. */
const MOST_MODES = 4

const MODE_ICONS = commandIcons('mode')

type Mode = ChoicePart['options'][number]

export interface ModePadProps {
  readonly modes: ChoicePart
  readonly option: Mode
  readonly tile: DeviceTile
  readonly current: boolean
  readonly commands: TileCommands
  readonly words?: PadProps['words']
}

const askMode = (commands: TileCommands, modes: ChoicePart, { value, label }: Mode): void =>
  void commands.ask({ command: modes.command, label: label.text, value })

/** The colour of the mode the device is in: full while it works, its outline while it waits. */
const modeFill = (tile: DeviceTile): string =>
  tile.tone === 'muted'
    ? 'bg-neutral-fill text-neutral-on'
    : toneClass(tile.tone, tile.lit === true)

/** Whether each mode has a picture of its own to be pressed by. */
export const hasModeIcons = ({ options }: ChoicePart): boolean =>
  options.every(({ value }) => MODE_ICONS.has(value))

export function ModePad(props: ModePadProps): ReactNode {
  const { modes, option, tile, current, commands, words } = props
  const icon = useIcon(MODE_ICONS.get(option.value))
  return (
    <Pad
      icon={icon}
      label={option.label.text}
      words={words}
      pressed={current}
      fill={current ? modeFill(tile) : undefined}
      className="min-w-0 flex-1"
      disabled={current || commands.blocked}
      onPress={() => askMode(commands, modes, option)}
    />
  )
}

export function ModeList({ modes, commands, tile, name }: ModeListProps): ReactNode {
  const { t } = useTranslation()
  const current = modes.options.find(({ value }) => value === modes.current)
  const Icon = useIcon(current && MODE_ICONS.get(current.value))
  const label = name ?? t('dashboards.large.mode')
  return (
    // The wrapper of the menu is no wider than its words: here it fills its place.
    <div className="grid min-w-0 flex-1 *:grid">
      <Dropdown>
        <DropdownTrigger
          aria-label={current ? `${label}: ${current.label.text}` : label}
          disabled={commands.blocked}
          className={cn(
            PAD,
            'w-full gap-2 px-3 text-sm font-semibold',
            tile && current ? modeFill(tile) : 'bg-surface-hover text-foreground',
          )}
        >
          {tile && current && <Icon className="size-4.5 shrink-0" aria-hidden />}
          <span className="truncate">{current?.label.text ?? label}</span>
          {!tile && <ChevronDown className="size-4 shrink-0" aria-hidden />}
        </DropdownTrigger>
        <DropdownContent align="start">
          {modes.options.map((option) => (
            <DropdownItem
              key={option.value}
              {...(option.value === modes.current && { icon: Check })}
              onClick={() => askMode(commands, modes, option)}
            >
              {option.label.text}
            </DropdownItem>
          ))}
        </DropdownContent>
      </Dropdown>
    </div>
  )
}

export interface ModeListProps {
  readonly modes: ChoicePart
  readonly commands: TileCommands
  /** Drawn in the colour of the mode it is in, with its icon. */
  readonly tile?: DeviceTile
  /** What is chosen, where that is not the mode. */
  readonly name?: string
}

function ModeRow({ tile, commands }: Pick<LargeProps, 'tile' | 'commands'>): ReactNode {
  const modes = choiceOf(tile)
  if (!modes) return null
  if (modes.options.length > MOST_MODES) {
    return (
      <div className="flex">
        <ModeList modes={modes} commands={commands} />
      </div>
    )
  }
  return (
    <div className="flex gap-1.5">
      {modes.options.map((option) => (
        <ModePad
          key={option.value}
          modes={modes}
          option={option}
          tile={tile}
          current={option.value === modes.current}
          commands={commands}
        />
      ))}
    </div>
  )
}

export interface DialFaceProps {
  readonly tile: DeviceTile
  readonly thermal: TileThermal
  /** Its range, and the target as the person has pressed it so far. */
  readonly target: { readonly value: number; readonly min: number; readonly max: number } | null
}

/** Without a range nothing on the arc can be placed: it stays grey. */
const NO_RANGE = { min: 0, max: 40 }

export function DialFace({ tile, thermal, target }: DialFaceProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { current, targetRange } = thermal
  const words = (value: number | null): string => withUnit(value, thermal.unit, i18n.language)
  const wanted = target?.value ?? thermal.target
  const main =
    targetRange !== null
      ? `${words(targetRange.low)} – ${words(targetRange.high)}`
      : words(wanted ?? current)
  const alone = targetRange === null && wanted === null
  const off = tile.tone === 'muted'
  return (
    <Dial
      readOnly
      enabled={target !== null && !off}
      value={wanted ?? current ?? 0}
      min={target?.min ?? NO_RANGE.min}
      max={target?.max ?? NO_RANGE.max}
      step={1}
      tone={tile.tone}
      ariaLabel={t(alone ? 'dashboards.large.temperature' : 'dashboards.large.target')}
      gauge={{
        marker: null,
        band:
          target === null || current === null || off
            ? null
            : { from: current, to: target.value, waits: tile.lit !== true },
      }}
    >
      <span
        className={cn(
          'font-semibold tabular-nums text-foreground',
          targetRange === null ? 'text-2xl leading-7' : 'text-base',
        )}
      >
        {main}
      </span>
      {!alone && current !== null && (
        <span className="text-xs leading-4 text-foreground-muted">
          {t('dashboards.large.now', { value: words(current) })}
        </span>
      )}
    </Dial>
  )
}

interface ThermalLayoutProps extends Omit<ThermalControlProps, 'deviceId'> {
  readonly thermal: TileThermal
  readonly target: DialFaceProps['target']
  /** The two buttons of its target; none where it has no target to set. */
  readonly steps?: ReactNode
}

function ThermalLayout(props: ThermalLayoutProps): ReactNode {
  const { tile, commands, thermal, target, steps, wide } = props
  const modes = choiceOf(tile)
  const presses = pressesOf(tile).length > 0
  // Alone they have room for their words; beside the modes they leave the room to those.
  const pads = (words?: 'beside', className?: string) => (
    <TilePads tile={tile} commands={commands} words={words} className={cn('min-h-11', className)} />
  )
  const face = <DialFace tile={tile} thermal={thermal} target={target} />
  if (wide) {
    return (
      <div className="flex h-full items-stretch gap-3">
        <div className="flex min-w-0 flex-1 flex-col justify-end gap-2">
          <ModeRow tile={tile} commands={commands} />
          {(presses || steps !== undefined) && (
            <div className="flex flex-wrap gap-2">
              {pads(steps === undefined ? 'beside' : undefined)}
              {steps}
            </div>
          )}
        </div>
        {/* It starts beside the name, so it has the whole height of the tile. */}
        <div className="-mt-12 grid w-37.5 shrink-0 place-items-center">{face}</div>
      </div>
    )
  }
  return (
    <div className="flex h-full flex-col gap-2">
      <div
        className={cn(
          'mx-auto grid min-h-0 w-full flex-1 place-items-center',
          // Two rows of buttons leave less height, which the dial takes from its width.
          (presses || modes) && steps !== undefined ? 'max-w-35' : 'max-w-41',
        )}
      >
        {face}
      </div>
      {(presses || modes) && (
        <div className="flex flex-wrap gap-2">
          {modes ? pads(undefined, 'flex-none') : pads(steps === undefined ? 'beside' : undefined)}
          {modes && <ModeList modes={modes} commands={commands} />}
        </div>
      )}
      {steps !== undefined && <div className="flex gap-2">{steps}</div>}
    </div>
  )
}

interface SetpointProps extends Omit<ThermalControlProps, 'deviceId'> {
  readonly thermal: TileThermal
  readonly stepper: StepperPart
}

export interface Setpoint {
  readonly stepper: StepperPart
  /** The target as the person has pressed it so far; `null` while nobody knows it. */
  readonly target: DialFaceProps['target']
  /** Nothing can be pressed: the hub is away, or there is no number to start from. */
  readonly none: boolean
  readonly step: (by: number) => void
}

export function useSetpoint(stepper: StepperPart, commands: TileCommands): Setpoint {
  const { min, max } = stepper
  const { value, step } = useSteppedValue(stepper.value, min, max, (next) =>
    commands.ask({ command: stepper.command, label: stepper.plus.label.text, value: next }),
  )
  return {
    stepper,
    target: value === null ? null : { value, min, max },
    none: !commands.connected || value === null,
    step,
  }
}

export interface StepPadProps {
  readonly setpoint: Setpoint
  readonly to: 'minus' | 'plus'
  readonly className?: string
}

export function StepPad({ setpoint, to, className }: StepPadProps): ReactNode {
  const { stepper, target, none, step } = setpoint
  const { icon, label } = stepper[to]
  const Icon = useIcon(icon)
  const atEnd =
    target !== null && (to === 'minus' ? target.value <= target.min : target.value >= target.max)
  return (
    <Pad
      icon={Icon}
      label={label.text}
      className={cn('flex-1', className)}
      disabled={none || atEnd}
      onPress={() => step(to === 'minus' ? -stepper.step : stepper.step)}
    />
  )
}

function WithSetpoint({ stepper, ...rest }: SetpointProps): ReactNode {
  const setpoint = useSetpoint(stepper, rest.commands)
  return (
    <ThermalLayout
      {...rest}
      target={setpoint.target}
      steps={
        <>
          <StepPad setpoint={setpoint} to="minus" />
          <StepPad setpoint={setpoint} to="plus" />
        </>
      }
    />
  )
}

export interface ThermalControlProps extends LargeProps {
  readonly wide: boolean
}

export const isWide = ({ h }: GridSize): boolean => h < 3

export function ThermalControl({ deviceId: _, ...props }: ThermalControlProps): ReactNode {
  const { tile } = props
  const stepper = stepperOf(tile, 'setpoint')
  const { thermal } = tile
  if (!thermal) return null
  if (stepper) return <WithSetpoint {...props} thermal={thermal} stepper={stepper} />
  return <ThermalLayout {...props} thermal={thermal} target={null} />
}
