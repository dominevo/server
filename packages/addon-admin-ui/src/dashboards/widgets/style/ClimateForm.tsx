/** A thermostat: its target between two buttons, its dial where there is room, its modes. */
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type ChoicePart, choiceOf, pressesOf, stepperOf } from '../../model/large-form'
import { withUnit } from '../../model/tenths'
import type { PadProps } from '../large/Pad'
import {
  DialFace,
  type DialFaceProps,
  ModeList,
  ModePad,
  type Setpoint,
  StepPad,
  useSetpoint,
} from '../large/ThermalControl'
import { TilePads } from '../large/TilePads'
import type { ControlProps } from './control-props'
import { BesideColumn, Block, FIXED, Header, IN_ROW, Strip } from './parts'

const WIDE = 4
/** More modes than these are a list. */
const MOST_IN_ROW = 4
const MOST_IN_BLOCK = 6

interface ModesProps {
  readonly modes: ChoicePart
  readonly control: ControlProps
  readonly words?: PadProps['words']
}

const ModePads = ({ modes, control, words }: ModesProps): ReactNode =>
  modes.options.map((option) => (
    <ModePad
      key={option.value}
      modes={modes}
      option={option}
      tile={control.tile}
      current={option.value === modes.current}
      commands={control.commands}
      words={words}
    />
  ))

interface ThermalFormProps {
  readonly control: ControlProps
  /** `null` for one whose target cannot be set, or not by one number. */
  readonly setpoint: Setpoint | null
}

function ThermalForm({ control, setpoint }: ThermalFormProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { size, tile, commands, look } = control
  const { thermal } = tile
  if (!thermal) return null
  const modes = choiceOf(tile)
  const presses = pressesOf(tile).length > 0
  const target: DialFaceProps['target'] = setpoint?.target ?? null
  const words = (value: number | null): string => withUnit(value, thermal.unit, i18n.language)
  const step = (to: 'minus' | 'plus', className: string): ReactNode =>
    setpoint && <StepPad setpoint={setpoint} to={to} className={className} />
  const dial = (
    <div className="grid min-h-0 min-w-0 flex-1 place-items-center">
      <DialFace tile={tile} thermal={thermal} target={target} />
    </div>
  )
  const pads = (named?: PadProps['words']): ReactNode => (
    <TilePads tile={tile} commands={commands} words={named} className={IN_ROW} />
  )
  if (size.h === 1) {
    const { current, targetRange } = thermal
    const wanted = targetRange
      ? `${words(targetRange.low)} – ${words(targetRange.high)}`
      : words(target?.value ?? thermal.target ?? current)
    return (
      <Strip
        control={control}
        value={current === null ? '' : t('dashboards.large.now', { value: words(current) })}
      >
        {step('minus', FIXED)}
        <p
          aria-live="polite"
          className="grid min-w-0 flex-1 place-items-center truncate text-xl font-semibold tabular-nums text-foreground"
        >
          {wanted}
        </p>
        {step('plus', FIXED)}
        {size.w >= WIDE &&
          (modes ? <ModeList modes={modes} commands={commands} tile={tile} /> : pads('beside'))}
      </Strip>
    )
  }
  const steps = setpoint && (
    <div className="flex h-11.5 shrink-0 gap-2">
      {step('minus', IN_ROW)}
      {step('plus', IN_ROW)}
    </div>
  )
  if (size.w < WIDE) {
    if (size.h === 2 && setpoint) {
      return (
        <Block control={control} look={look}>
          <BesideColumn bar={<div className="grid h-full">{dial}</div>}>
            {step('plus', 'min-h-0 flex-1')}
            {step('minus', 'min-h-0 flex-1')}
          </BesideColumn>
        </Block>
      )
    }
    return (
      <Block control={control} look={look}>
        {dial}
        {steps ?? (presses && <div className="flex h-11.5 shrink-0 gap-2">{pads()}</div>)}
      </Block>
    )
  }
  const tall = size.h > 2
  const listed = modes !== undefined && modes.options.length > (tall ? MOST_IN_BLOCK : MOST_IN_ROW)
  const choices = (
    <>
      {modes && !listed && (
        <div
          className={
            tall
              ? 'grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-1.5'
              : 'flex min-h-0 flex-1 gap-1.5'
          }
        >
          <ModePads modes={modes} control={control} words={tall ? 'under' : undefined} />
        </div>
      )}
      {modes && listed && (
        <div className="flex min-h-11 flex-1">
          <ModeList modes={modes} commands={commands} tile={tile} />
        </div>
      )}
      {!modes && presses && <div className="flex min-h-0 flex-1 gap-2">{pads('beside')}</div>}
      {steps}
    </>
  )
  return (
    <div data-look={look} className="flex h-full gap-3 bg-surface p-3">
      {/* Four modes a finger can hit beside each other: the dial takes what is left. */}
      <div className={cn('flex flex-col gap-3', tall ? 'min-w-0 flex-1' : 'min-w-48.5 flex-3')}>
        <Header control={control} />
        {tall ? dial : <div className="flex min-h-0 flex-1 flex-col gap-2">{choices}</div>}
      </div>
      <div className={cn('flex min-w-0 flex-col gap-2', tall ? 'flex-1' : 'flex-2')}>
        {tall ? choices : dial}
      </div>
    </div>
  )
}

export function ClimateForm(props: ControlProps): ReactNode {
  // The temperature of the room is on the dial, and is not said twice.
  const control = { ...props, line: props.tile.stateText.text || props.line }
  const setpoint = stepperOf(control.tile, 'setpoint')
  return setpoint ? (
    <WithSetpoint control={control} stepper={setpoint} />
  ) : (
    <ThermalForm control={control} setpoint={null} />
  )
}

interface WithSetpointProps {
  readonly control: ControlProps
  readonly stepper: NonNullable<ReturnType<typeof stepperOf>>
}

const WithSetpoint = ({ control, stepper }: WithSetpointProps): ReactNode => (
  <ThermalForm control={control} setpoint={useSetpoint(stepper, control.commands)} />
)
