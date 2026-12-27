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
import { withUnit } from '../tenths'
import type { TileCommands } from '../use-tile-commands'
import { pressesOf, secondaryOf, stepperOf } from './large-form'
import { litFill, PAD, Pad } from './Pad'
import { padCount, TilePads } from './TilePads'
import { useLargeDetail } from './use-large-detail'

/** The fill of what has no colour of its own to show. */
const NEUTRAL = 'bg-neutral-fill text-neutral-on'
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

function ColourMenu({ colours, commands }: ColourMenuProps): ReactNode {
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

export function LevelControl({ tile, deviceId, commands }: LargeProps): ReactNode {
  const percent = usePercent()
  const detail = useLargeDetail(tile, deviceId)
  const level = stepperOf(tile, 'level')
  // A stepper moves by tens: the value beside it is exact.
  const value = (secondaryOf(tile, 'level') ?? level)?.value ?? null
  const colours = detail.ofRow('color').filter((one) => one.kind === 'action')
  const { t } = useTranslation()
  const label = t('dashboards.large.level')
  if (!level) return null
  return (
    <BarRow
      buttons={padCount(tile) + (colours.length > 0 ? 1 : 0)}
      bar={
        <ValueBar
          ariaLabel={label}
          orientation="vertical"
          value={value}
          min={0}
          max={100}
          step={1}
          valueText={percent}
          handle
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
      }
    >
      <TilePads tile={tile} commands={commands} />
      {colours.length > 0 && <ColourMenu colours={colours} commands={commands} />}
    </BarRow>
  )
}

/** It hangs from the top, like what it stands for: the more open, the less of it is drawn. */
export function PositionControl({ tile, commands }: LargeProps): ReactNode {
  const percent = usePercent()
  const { t } = useTranslation()
  const position = secondaryOf(tile, 'position')
  const label = t('dashboards.large.position')
  if (!position) return null
  return (
    <BarRow
      buttons={padCount(tile)}
      bar={
        <ValueBar
          ariaLabel={label}
          orientation="vertical"
          fillFrom="end"
          value={position.value}
          min={0}
          max={100}
          step={1}
          valueText={percent}
          handle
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
      }
    >
      {/* Up and down are directions: neither is the state. */}
      <TilePads tile={{ ...tile, lit: false }} commands={commands} />
    </BarRow>
  )
}

/** The steps of a fan, when they are few enough to press; `undefined` = one bar. */
function segmentsOf(step: number | undefined): number | undefined {
  if (step === undefined || step <= 0) return undefined
  const count = Math.round(100 / step)
  return count >= 2 && count <= MOST_SEGMENTS ? count : undefined
}

export function SpeedControl({ tile, deviceId, commands }: LargeProps): ReactNode {
  const percent = usePercent()
  const { t } = useTranslation()
  const detail = useLargeDetail(tile, deviceId)
  const speed = stepperOf(tile, 'speed')
  const value = (secondaryOf(tile, 'speed') ?? speed)?.value ?? null
  const slider = detail.find('slider', 'fan.speed')
  const direction = detail.find('picker', 'fan.direction')
  const label = slider?.label.text ?? t('dashboards.large.speed')
  if (!speed) return null
  const segments = segmentsOf(slider?.step)
  const [ahead] = direction?.options ?? []
  const other = direction?.options.find(({ value }) => value !== direction.current)
  return (
    <BarRow
      buttons={padCount(tile) + (direction && other ? 1 : 0)}
      bar={
        <ValueBar
          ariaLabel={label}
          orientation="vertical"
          value={value}
          min={0}
          max={100}
          step={segments === undefined ? (slider?.step ?? 1) : 100 / segments}
          {...(segments !== undefined && { segments })}
          valueText={percent}
          handle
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
      }
    >
      <TilePads tile={tile} commands={commands} />
      {direction && other && (
        <Pad
          icon={direction.current === ahead?.value ? RotateCw : RotateCcw}
          label={direction.label.text}
          className="min-h-0 flex-1"
          disabled={commands.blocked}
          onPress={() =>
            void commands.ask({
              command: { via: 'control', control: direction.id },
              label: direction.label.text,
              value: other.value,
            })
          }
        />
      )}
    </BarRow>
  )
}
