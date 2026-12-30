/** The controls of the "Complete" style, one under the other, each under its name. */
import {
  LIGHT_PALETTE,
  LIGHT_WHITE_MAX_K,
  LIGHT_WHITE_MIN_K,
  LIGHT_WHITE_STEP_K,
  type LightRgb,
} from '@dominevo/types'
import { Button, cn, ValueBar } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DetailControlPart } from '../../../detail/DetailControls'
import { DetailOscillation } from '../../../detail/DetailOscillation'
import { askOfAction, askOfToggle } from '../../../detail/detail-asks'
import { type ChoicePart, stepperOf } from '../../../model/large-form'
import { withUnit } from '../../../model/tenths'
import { energyNodes } from '../../energy-nodes'
import { useEnergy } from '../../energy-read'
import { AlarmControl } from '../../large/AlarmControl'
import { type LargeProps, NEUTRAL, segmentsOf } from '../../large/BarControls'
import { Cover } from '../../large/Cover'
import { litFill, PAD, Pad } from '../../large/Pad'
import { Mute, Transport, Volume } from '../../large/PlayerTile'
import { hasModeIcons, ModeList, ModePad, StepPad, useSetpoint } from '../../large/ThermalControl'
import { PartPad, RemotePad } from '../../large/TilePads'
import { playingWords, useCover } from '../../large/use-cover'
import { Waiting } from '../../TileCard'
import { useIcon } from '../../TileFrame'
import { EnergyParts } from '../EnergyForm'
import { factRows, pressRows, wordsFit } from './complete-fit'
import type { CompletePart, ControlOf, Press } from './complete-parts'
import type { LightColour } from './use-light-colour'

export interface PartProps extends LargeProps {
  /** Its icon in its tone, for a player without a picture. */
  readonly icon: ReactNode
  readonly name: string
  readonly width: number
  readonly light: LightColour
}

interface LabelledProps {
  readonly label: string
  readonly children: ReactNode
}

function Labelled({ label, children }: LabelledProps): ReactNode {
  return (
    <div className="flex h-full flex-col gap-1.5">
      <p className="truncate text-xs leading-4 text-foreground-muted">{label}</p>
      <div className="flex min-h-11 flex-1 flex-col">{children}</div>
    </div>
  )
}

const FULL = 'min-h-11 flex-1'
const EACH = 'min-h-11 min-w-0 flex-auto'

const via = (control: string) => ({ via: 'control', control }) as const

interface OfControl<K extends Parameters<typeof DetailControlPart>[0]['control']['kind']>
  extends Pick<PartProps, 'tile' | 'commands'> {
  readonly control: ControlOf<K>
}

function Level({ control, tile, commands }: OfControl<'slider'>): ReactNode {
  const { language } = useTranslation().i18n
  const { id, label, value, min, max, step, unit } = control
  // The steps of a fan are few enough to press one by one.
  const segments = id === 'fan.speed' ? segmentsOf(step) : undefined
  return (
    <Labelled label={label.text}>
      <ValueBar
        ariaLabel={label.text}
        value={value}
        min={min}
        max={max}
        step={segments === undefined ? step : 100 / segments}
        {...(segments !== undefined && { segments })}
        valueText={(shown) => withUnit(shown, unit, language)}
        handle
        className={FULL}
        fillClassName={(tile.kind === 'cover' ? undefined : litFill(tile)) ?? NEUTRAL}
        disabled={!commands.connected}
        onCommit={(next) => commands.ask({ command: via(id), label: label.text, value: next })}
      />
    </Labelled>
  )
}

function Setpoint({ control, tile, commands }: OfControl<'slider'>): ReactNode {
  const { t, i18n } = useTranslation()
  const { id, label, value, min, max, step, unit } = control
  const own = stepperOf(tile, 'setpoint')
  const glyph = (key: 'less' | 'more', icon: 'minus' | 'plus') => ({
    label: { ...label, text: t(`dashboards.detail.${key}`, { name: label.text }) },
    icon,
  })
  const setpoint = useSetpoint(
    own ?? {
      type: 'stepper',
      command: via(id),
      value,
      min,
      max,
      step,
      unit,
      minus: glyph('less', 'minus'),
      plus: glyph('more', 'plus'),
    },
    commands,
  )
  return (
    <Labelled label={label.text}>
      <div className="flex min-h-0 flex-1 items-stretch gap-2">
        <StepPad setpoint={setpoint} to="minus" />
        <p
          aria-live="polite"
          className="grid flex-1 place-items-center text-2xl font-semibold leading-7.5 tabular-nums text-foreground"
        >
          {withUnit(setpoint.target?.value ?? null, unit, i18n.language)}
        </p>
        <StepPad setpoint={setpoint} to="plus" />
      </div>
    </Labelled>
  )
}

const isOff = ({ tile }: Pick<PartProps, 'tile'>): boolean => tile.state === 'off'

function White({ tile, commands, light }: PartProps): ReactNode {
  const { t, i18n } = useTranslation()
  const label = t('dashboards.complete.white')
  return (
    <Labelled label={label}>
      <ValueBar
        ariaLabel={label}
        value={light.kelvin}
        min={LIGHT_WHITE_MIN_K}
        max={LIGHT_WHITE_MAX_K}
        step={LIGHT_WHITE_STEP_K}
        valueText={(kelvin) => withUnit(kelvin, 'K', i18n.language)}
        handle
        className={FULL}
        fillClassName={NEUTRAL}
        disabled={!commands.connected || isOff({ tile })}
        onCommit={light.setWhite}
      />
    </Labelled>
  )
}

const SWATCHES = 6

interface SwatchProps {
  readonly rgb: LightRgb
  readonly disabled: boolean
  readonly onPress: () => void
}

function Swatch({ rgb: { r, g, b }, disabled, onPress }: SwatchProps): ReactNode {
  return (
    <Button
      type="button"
      variant="unstyled"
      aria-label={`RGB ${r} ${g} ${b}`} // i18n-ignore: colour notation (RGB channels), not prose
      disabled={disabled}
      onClick={onPress}
      className="aspect-square min-w-0 max-w-11 flex-1 rounded-full disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      style={{ backgroundColor: `rgb(${r}, ${g}, ${b})` }} // ui-check-ok: a colour sent to the device (data), not a theme colour
    />
  )
}

function Colours({ tile, commands, light }: PartProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Labelled label={t('dashboards.large.colour')}>
      <div className="flex min-h-11 flex-1 items-center justify-between gap-2">
        {LIGHT_PALETTE.slice(0, SWATCHES).map((rgb) => (
          <Swatch
            key={`${rgb.r}-${rgb.g}-${rgb.b}`}
            rgb={rgb}
            disabled={commands.blocked || isOff({ tile })}
            onPress={() => void light.setColour(rgb)}
          />
        ))}
      </div>
    </Labelled>
  )
}

function ActionPress({ control, tile, commands }: OfControl<'action'>): ReactNode {
  const icon = useIcon(control.icon)
  const label = control.label.text
  return (
    <Pad
      icon={icon}
      label={label}
      words="beside"
      className={EACH}
      disabled={commands.blocked}
      onPress={() =>
        void commands.ask({
          command: via(control.id),
          label,
          confirm: askOfAction(tile, control),
        })
      }
    />
  )
}

function TogglePress({ control, tile, commands }: OfControl<'toggle'>): ReactNode {
  const { on } = control
  const icon = useIcon(on === null ? 'circle-question-mark' : on ? 'check' : 'circle')
  const label = control.label.text
  const value = on === true ? 'off' : 'on'
  return (
    <Pad
      icon={icon}
      label={label}
      words="beside"
      // Nobody knows which way it is: neither on nor off.
      {...(on !== null && { pressed: on })}
      fill={on === true ? NEUTRAL : undefined}
      // On is not a state it cannot be asked for: what takes no command is faded either way.
      className={cn(EACH, 'disabled:opacity-50')}
      disabled={commands.blocked}
      onPress={() =>
        void commands.ask({
          command: via(control.id),
          label,
          value,
          confirm: value === 'on' ? askOfToggle(tile, control) : null,
        })
      }
    />
  )
}

function OnePress({
  press,
  ...rest
}: { readonly press: Press } & Omit<OfControl<'action'>, 'control'>) {
  if (press.from === 'tile') {
    return <PartPad part={press.part} words="beside" className={EACH} {...rest} />
  }
  const { control } = press
  return control.kind === 'action' ? (
    <ActionPress control={control} {...rest} />
  ) : (
    <TogglePress control={control} {...rest} />
  )
}

interface PressesProps extends PartProps {
  readonly part: Extract<CompletePart, { readonly type: 'presses' }>
}

function Presses({ part, tile, commands, width }: PressesProps): ReactNode {
  const { t } = useTranslation()
  const label = part.label ?? t(`dashboards.complete.${part.of}`)
  return (
    <Labelled label={label}>
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {pressRows(part.presses, width).map((row, at) => (
          <div key={at} className="flex min-h-11 flex-1 gap-2">
            {row.map((press, index) => (
              <OnePress key={index} press={press} tile={tile} commands={commands} />
            ))}
          </div>
        ))}
      </div>
    </Labelled>
  )
}

/** An icon each is still wide enough to press. */
const MOST_ICONS = 6

function Choice({ control, tile, commands, width }: OfControl<'picker'> & PartProps): ReactNode {
  const { id, label, current, options } = control
  const [first] = options
  if (!first) return null
  const choice: ChoicePart = {
    type: 'choice',
    command: via(id),
    label,
    icon: 'settings',
    current,
    options,
  }
  const words = options.map((option) => option.label.text)
  if (wordsFit(words, width)) {
    return (
      <Labelled label={label.text}>
        <div role="group" aria-label={label.text} className="flex min-h-0 flex-1 gap-2">
          {options.map((option) => {
            const isCurrent = option.value === current
            return (
              <Button
                key={option.value}
                type="button"
                variant="unstyled"
                aria-pressed={isCurrent}
                disabled={isCurrent || commands.blocked}
                className={cn(
                  PAD,
                  'min-w-0 flex-auto px-2 text-sm font-semibold',
                  isCurrent
                    ? NEUTRAL
                    : 'bg-surface-hover text-foreground hover:bg-border disabled:opacity-50',
                )}
                onClick={() =>
                  void commands.ask({
                    command: via(id),
                    label: option.label.text,
                    value: option.value,
                  })
                }
              >
                {option.label.text}
              </Button>
            )
          })}
        </div>
      </Labelled>
    )
  }
  if (options.length <= MOST_ICONS && hasModeIcons(choice)) {
    const now = options.find(({ value }) => value === current)
    return (
      <Labelled label={now ? `${label.text}: ${now.label.text}` : label.text}>
        <div role="group" aria-label={label.text} className="flex min-h-0 flex-1 gap-1.5">
          {options.map((option) => (
            <ModePad
              key={option.value}
              modes={choice}
              option={option}
              tile={tile}
              current={option.value === current}
              commands={commands}
            />
          ))}
        </div>
      </Labelled>
    )
  }
  return (
    <Labelled label={label.text}>
      <div className="flex min-h-0 flex-1">
        <ModeList modes={choice} commands={commands} name={label.text} />
      </div>
    </Labelled>
  )
}

function NowPlaying({ tile, icon, name }: PartProps): ReactNode {
  const cover = useCover(tile)
  const { title, under } = playingWords(cover.playing, name, true)
  return (
    <div className="flex h-full min-h-11 items-center gap-3">
      <div className="flex size-11 flex-none overflow-hidden rounded-lg">
        <Cover cover={cover} icon={icon} plain />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold leading-4.5 text-foreground">{title}</p>
        {under !== '' && (
          <p className="truncate text-xs leading-4 text-foreground-muted">{under}</p>
        )}
      </div>
    </div>
  )
}

function PlayerButtons({ tile, commands }: PartProps): ReactNode {
  return (
    <div className="flex h-full min-h-11 gap-2">
      <Transport tile={tile} commands={commands} plain className="min-h-11 min-w-0 flex-1" />
      {tile.remote === true && (
        <RemotePad commands={commands} words="beside" className="min-h-11" />
      )}
    </div>
  )
}

function PlayerVolume({ tile, commands }: PartProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Labelled label={t('dashboards.large.volume')}>
      <div className="flex min-h-0 flex-1 gap-2">
        <Mute tile={tile} commands={commands} className="min-h-11 w-11.5 flex-none" />
        <Volume tile={tile} commands={commands} className="h-full" />
      </div>
    </Labelled>
  )
}

function Flow({ deviceId, width }: PartProps): ReactNode {
  const { t } = useTranslation()
  const read = useEnergy(deviceId)
  if (read.status === 'pending') return <Waiting />
  const parts = read.status === 'ok' && read.data !== null ? energyNodes(read.data) : []
  if (parts.length === 0) {
    return (
      <p className="text-sm text-foreground-muted">
        {t(read.status === 'ok' ? 'dashboards.energy.nothing' : 'dashboards.tile.notRead')}
      </p>
    )
  }
  return (
    <div className="flex h-full items-center" data-width={width}>
      <EnergyParts parts={parts} size={{ w: 4, h: 2 }} />
    </div>
  )
}

type FactsPart = Extract<CompletePart, { readonly type: 'facts' }>

function Fact({ fact }: { readonly fact: FactsPart['facts'][number] }): ReactNode {
  const Icon = useIcon(fact.icon ?? undefined)
  const alarming = fact.tone === 'danger' || fact.tone === 'warning'
  return (
    <span
      className={cn(
        'inline-flex h-6 min-w-0 items-center gap-1.5 text-sm tabular-nums',
        alarming ? 'text-warning' : 'text-foreground',
      )}
    >
      {fact.icon !== null && <Icon className="size-4 shrink-0 text-foreground-muted" aria-hidden />}
      <span className="truncate">{fact.text.text}</span>
    </span>
  )
}

function Facts({ part, width }: { readonly part: FactsPart; readonly width: number }): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      {factRows(part.facts, width).map((row, at) => (
        <div key={at} className="flex gap-4">
          {row.map((fact) => (
            <Fact key={fact.id} fact={fact} />
          ))}
        </div>
      ))}
    </div>
  )
}

export interface OnePartProps extends PartProps {
  readonly part: Exclude<CompletePart, { readonly type: 'history' }>
}

export function OnePart({ part, ...props }: OnePartProps): ReactNode {
  switch (part.type) {
    case 'playing':
      return <NowPlaying {...props} />
    case 'transport':
      return <PlayerButtons {...props} />
    case 'volume':
      return <PlayerVolume {...props} />
    case 'alarm':
      return (
        <AlarmControl
          tile={props.tile}
          deviceId={props.deviceId}
          commands={props.commands}
          grid="wide"
        />
      )
    case 'flow':
      return <Flow {...props} />
    case 'level':
      return <Level control={part.control} {...props} />
    case 'setpoint':
      return <Setpoint control={part.control} {...props} />
    case 'white':
      return <White {...props} />
    case 'colours':
      return <Colours {...props} />
    case 'presses':
      return <Presses part={part} {...props} />
    case 'choice':
      return <Choice control={part.control} {...props} />
    case 'typed':
      return (
        <DetailControlPart control={part.control} tile={props.tile} commands={props.commands} />
      )
    case 'sweep':
      return <DetailOscillation axis={part.axis} commands={props.commands} />
    case 'facts':
      return <Facts part={part} width={props.width} />
  }
}
