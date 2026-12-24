/** The buttons of a tile, drawn from the units the hub sends: right to left in priority order. */
import type { DeviceTile, TileRowAction, TileRowPart, TileRowUnit } from '@dominevo/types'
import {
  Button,
  cn,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
} from '@dominevo/ui-library'
import { Check, Gamepad2 } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TONE_FILL, useIcon } from './TileFrame'
import { runsPrimary, type ShownControls } from './tile-controls'
import { type TileCommands, useSteppedValue } from './use-tile-commands'

const NEUTRAL = 'bg-surface-hover text-foreground hover:bg-border'
const PRESSABLE =
  'inline-flex h-8 items-center justify-center rounded-lg transition-colors cursor-pointer disabled:cursor-default disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

interface PartProps<P> {
  readonly part: P
  readonly tile: DeviceTile
  readonly commands: TileCommands
  readonly labelled: boolean
  /** The only button of its unit: it can carry the state. Up, stop and down are directions. */
  readonly alone: boolean
}

interface GlyphButtonProps {
  readonly icon: string
  readonly label: string
  readonly labelled?: boolean
  readonly className?: string
  readonly disabled?: boolean
  readonly pressed?: boolean
  readonly onPress: () => void
}

function GlyphButton(props: GlyphButtonProps): ReactNode {
  const { icon, label, labelled = false, className, disabled, pressed, onPress } = props
  const Icon = useIcon(icon)
  return (
    <Button
      type="button"
      variant="unstyled"
      aria-label={label}
      aria-pressed={pressed}
      title={labelled ? undefined : label}
      disabled={disabled}
      onClick={onPress}
      className={cn(PRESSABLE, labelled ? 'gap-2 px-2.5' : 'w-8.5', className ?? NEUTRAL)}
    >
      <Icon className="size-4" aria-hidden />
      {labelled && <span className="text-xs font-semibold">{label}</span>}
    </Button>
  )
}

function ActionPart(props: PartProps<TileRowAction>): ReactNode {
  const { part, tile, commands, labelled, alone } = props
  const lit = tile.lit === true && tile.tone !== 'muted'
  const solid = lit && alone && !labelled && runsPrimary(part, tile)
  return (
    <GlyphButton
      icon={part.icon}
      label={part.label.text}
      labelled={labelled}
      disabled={commands.blocked}
      className={solid ? TONE_FILL[tile.tone] : undefined}
      onPress={() =>
        void commands.ask({
          command: part.command,
          label: part.label.text,
          confirm: part.confirm,
          needsInput: part.needsInput,
        })
      }
    />
  )
}

type PartOf<T extends TileRowPart['type']> = Extract<TileRowPart, { readonly type: T }>

/** A state nobody reported offers both directions; a known one offers the other. */
function TogglePart(props: PartProps<PartOf<'toggle'>>): ReactNode {
  const { part, commands } = props
  if (part.on === null) {
    return (
      <>
        <ActionPart {...props} part={part.turnOn} />
        <ActionPart {...props} part={part.turnOff} />
      </>
    )
  }
  const next = part.on ? part.turnOff : part.turnOn
  return (
    <GlyphButton
      icon={next.icon}
      label={part.turnOn.label.text}
      pressed={part.on}
      disabled={commands.blocked}
      className={part.on ? 'bg-neutral-fill text-neutral-on' : undefined}
      onPress={() =>
        void commands.ask({
          command: next.command,
          label: next.label.text,
          confirm: next.confirm,
          needsInput: next.needsInput,
        })
      }
    />
  )
}

const UNIT_WITHOUT_SPACE = /^[%°]/

function useSteppedText(value: number | null, unit: string | null): string {
  const { i18n } = useTranslation()
  if (value === null) return '—'
  const number = value.toLocaleString(i18n.language, { maximumFractionDigits: 1 })
  if (unit === null) return number
  // A setpoint reads "21°", as on every small surface; the scale is the one of the home.
  if (unit.startsWith('°')) return `${number}°`
  return UNIT_WITHOUT_SPACE.test(unit) ? `${number}${unit}` : `${number} ${unit}`
}

function StepperPart({ part, commands }: PartProps<PartOf<'stepper'>>): ReactNode {
  const { value, step } = useSteppedValue(part.value, part.min, part.max, (next) =>
    commands.ask({ command: part.command, label: part.plus.label.text, value: next }),
  )
  const Minus = useIcon(part.minus.icon)
  const Plus = useIcon(part.plus.icon)
  const text = useSteppedText(value, part.unit)
  const end = cn(PRESSABLE, 'w-7.5 hover:bg-border')
  return (
    <span className="inline-flex h-8 items-center rounded-lg bg-surface-hover text-foreground">
      <Button
        type="button"
        variant="unstyled"
        aria-label={part.minus.label.text}
        disabled={!commands.connected || value === null || value <= part.min}
        onClick={() => step(-part.step)}
        className={end}
      >
        <Minus className="size-3.5" aria-hidden />
      </Button>
      <span className="min-w-9.5 text-center text-xs font-semibold tabular-nums" aria-live="polite">
        {text}
      </span>
      <Button
        type="button"
        variant="unstyled"
        aria-label={part.plus.label.text}
        disabled={!commands.connected || value === null || value >= part.max}
        onClick={() => step(part.step)}
        className={end}
      >
        <Plus className="size-3.5" aria-hidden />
      </Button>
    </span>
  )
}

function ChoicePart({ part, commands }: PartProps<PartOf<'choice'>>): ReactNode {
  const Icon = useIcon(part.icon)
  const current = part.options.find((option) => option.value === part.current)
  const label = current ? `${part.label.text}: ${current.label.text}` : part.label.text
  return (
    <Dropdown>
      <DropdownTrigger
        aria-label={label}
        title={label}
        disabled={commands.blocked}
        className={cn(PRESSABLE, NEUTRAL, 'w-8.5')}
      >
        <Icon className="size-4" aria-hidden />
      </DropdownTrigger>
      <DropdownContent align="end">
        {part.options.map((option) => (
          <DropdownItem
            key={option.value}
            {...(option.value === part.current && { icon: Check })}
            onClick={() =>
              void commands.ask({
                command: part.command,
                label: option.label.text,
                value: option.value,
              })
            }
          >
            {option.label.text}
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  )
}

function Part(props: PartProps<TileRowPart>): ReactNode {
  const { part } = props
  switch (part.type) {
    case 'action':
      return <ActionPart {...props} part={part} />
    case 'toggle':
      return <TogglePart {...props} part={part} />
    case 'stepper':
      return <StepperPart {...props} part={part} />
    case 'choice':
      return <ChoicePart {...props} part={part} />
  }
}

interface UnitProps extends Omit<PartProps<TileRowPart>, 'part' | 'alone'> {
  readonly unit: TileRowUnit
}

function Unit({ unit, ...rest }: UnitProps): ReactNode {
  return (
    <div className="flex max-w-full gap-1.5">
      {unit.parts.map((part, at) => (
        <Part key={at} part={part} alone={unit.parts.length === 1} {...rest} />
      ))}
    </div>
  )
}

export interface TileControlsProps {
  readonly tile: DeviceTile
  readonly commands: TileCommands
  readonly shown: ShownControls
}

function RemoteButton({ commands }: { readonly commands: TileCommands }): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.tile.remote')
  return (
    <Button
      type="button"
      variant="unstyled"
      aria-label={label}
      title={label}
      onClick={commands.openDevice}
      className={cn(PRESSABLE, NEUTRAL, 'w-8.5')}
    >
      <Gamepad2 className="size-4" aria-hidden />
    </Button>
  )
}

export function TileControls({ tile, commands, shown }: TileControlsProps): ReactNode {
  if (shown.units.length === 0 && tile.remote !== true) return null
  return (
    <div className="absolute inset-x-3 bottom-3 flex flex-row-reverse flex-wrap-reverse gap-1.5">
      {shown.units.map((unit, at) => (
        <Fragment key={unit.id}>
          <Unit unit={unit} tile={tile} commands={commands} labelled={shown.labelled} />
          {at === 0 && tile.remote === true && <RemoteButton commands={commands} />}
        </Fragment>
      ))}
      {shown.units.length === 0 && <RemoteButton commands={commands} />}
    </div>
  )
}
