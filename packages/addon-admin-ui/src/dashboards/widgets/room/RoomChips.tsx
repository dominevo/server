/**
 * The lights, the climate and the covers of a room. Several of a kind open their list; the only one
 * of its kind is moved here, as its large control does, and opens the list when it cannot be.
 */
import { TILE_SECONDARY_VALUE_ACTION } from '@dominevo/types'
import { ValueBar } from '@dominevo/ui-library'
import { Blinds, Lightbulb, type LucideIcon, Thermometer } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { brightnessAsks, lampsSummary } from '../../model/lamps'
import { pressesOf, type StepperPart, secondaryOf, stepperOf } from '../../model/large-form'
import { isSilent, type RoomDevice } from '../../model/room-tiles'
import { withUnit } from '../../model/tenths'
import { litFill, Pad } from '../large/Pad'
import { useIcon } from '../TileFrame'
import { useSteppedValue } from '../use-tile-commands'
import { BarChip, ButtonsChip, Chip } from './Chip'
import { lampsFill } from './PowerPad'
import { RoomList } from './RoomList'
import { openShades, type RoomParts, targetsOf } from './room-parts'
import type { GroupCommands } from './use-group-commands'

const NEUTRAL = 'bg-neutral-fill text-neutral-on'
/** On a filled chip a button takes the colour of the chip. */
const ON_FILL = 'flex-1 bg-transparent text-current hover:bg-transparent hover:opacity-70'

interface KindProps {
  readonly devices: readonly RoomDevice[]
  readonly commands: GroupCommands
  readonly title: string
}

interface ListedChipProps extends KindProps {
  readonly icon: LucideIcon
  readonly words: string
  readonly fill?: string | undefined
}

function ListedChip({ devices, title, icon, words, fill }: ListedChipProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const unknown = devices.every(({ tile }) => isSilent(tile))
  return (
    <>
      <Chip
        icon={icon}
        words={unknown ? t('dashboards.room.noAnswer') : words}
        label={title}
        fill={fill}
        unknown={unknown}
        onPress={() => setOpen(true)}
      />
      {open && <RoomList title={title} devices={devices} onClose={() => setOpen(false)} />}
    </>
  )
}

const usePercent = (): ((value: number | null) => string) => {
  const { language } = useTranslation().i18n
  return (value) => withUnit(value, '%', language)
}

function LampsChip(props: KindProps): ReactNode {
  const { devices, commands } = props
  const { t } = useTranslation()
  const percent = usePercent()
  const { on, power, brightness } = lampsSummary(devices)
  const [only, ...others] = devices
  const icon = useIcon(others.length === 0 ? only?.tile.icon : undefined, 'lightbulb')
  const fill = lampsFill(devices)
  if (only && others.length === 0 && !isSilent(only.tile)) {
    const state = only.tile.stateText.text
    if (brightness && brightness.lamps.length > 0) {
      const label = t('dashboards.large.level')
      return (
        <BarChip icon={icon} words={on > 0 ? percent(brightness.value) : state}>
          <ValueBar
            ariaLabel={`${label}: ${only.tile.name}`}
            orientation="vertical"
            value={brightness.value}
            min={0}
            max={100}
            step={1}
            valueText={percent}
            handle
            fillClassName={fill ?? NEUTRAL}
            disabled={!commands.connected}
            onCommit={(value) => commands.askAll(brightnessAsks(devices, value, label))}
          />
        </BarChip>
      )
    }
    const [press] = power?.asks ?? []
    if (press) {
      return (
        <Chip
          icon={icon}
          words={state}
          label={`${press.ask.label}: ${only.tile.name}`}
          fill={fill}
          disabled={commands.blocked}
          onPress={() => void commands.askAll([press])}
        />
      )
    }
  }
  const words = t('dashboards.room.on', { count: on })
  return <ListedChip {...props} icon={Lightbulb} words={words} fill={fill} />
}

interface SetpointChipProps {
  readonly device: RoomDevice
  readonly stepper: StepperPart
  readonly unit: string
  readonly commands: GroupCommands
}

function SetpointChip({ device, stepper, unit, commands }: SetpointChipProps): ReactNode {
  const { language } = useTranslation().i18n
  const { command, min, max, step: by, minus, plus } = stepper
  const { value, step } = useSteppedValue(stepper.value, min, max, (next) =>
    commands.askAll([{ ...device, ask: { command, label: plus.label.text, value: next } }]),
  )
  const icon = useIcon(device.tile.icon, 'thermometer')
  const Minus = useIcon(minus.icon)
  const Plus = useIcon(plus.icon)
  const none = !commands.connected || value === null
  const name = device.tile.name
  return (
    <ButtonsChip icon={icon} words={withUnit(value, unit, language)} fill={litFill(device.tile)}>
      <Pad
        icon={Minus}
        label={`${minus.label.text}: ${name}`}
        className={ON_FILL}
        disabled={none || value <= min}
        onPress={() => step(-by)}
      />
      <Pad
        icon={Plus}
        label={`${plus.label.text}: ${name}`}
        className={ON_FILL}
        disabled={none || value >= max}
        onPress={() => step(by)}
      />
    </ButtonsChip>
  )
}

function ClimatesChip(props: KindProps): ReactNode {
  const { devices, commands } = props
  const { language } = useTranslation().i18n
  const [only, ...others] = devices
  if (only && others.length === 0 && !isSilent(only.tile)) {
    const stepper = stepperOf(only.tile, 'setpoint')
    const unit = only.tile.thermal?.unit
    if (stepper && unit !== undefined) {
      return <SetpointChip device={only} stepper={stepper} unit={unit} commands={commands} />
    }
  }
  const targets = targetsOf(devices)
  const degrees = (value: number): string => withUnit(value, '°', language)
  const words =
    targets === null
      ? '—'
      : targets.low === targets.high
        ? degrees(targets.low)
        : `${degrees(targets.low)} – ${degrees(targets.high)}`
  const fill = devices.map(({ tile }) => litFill(tile)).find((one) => one !== undefined)
  return <ListedChip {...props} icon={Thermometer} words={words} fill={fill} />
}

function ShadesChip(props: KindProps): ReactNode {
  const { devices, commands } = props
  const { t } = useTranslation()
  const percent = usePercent()
  const [only, ...others] = devices
  const icon = useIcon(others.length === 0 ? only?.tile.icon : undefined, 'blinds')
  if (only && others.length === 0 && !isSilent(only.tile)) {
    const position = secondaryOf(only.tile, 'position')
    if (position && pressesOf(only.tile).length > 0) {
      const label = t('dashboards.large.position')
      const command = { via: 'run' as const, action: TILE_SECONDARY_VALUE_ACTION.position }
      return (
        <BarChip icon={icon} words={percent(position.value)}>
          <ValueBar
            ariaLabel={`${label}: ${only.tile.name}`}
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
            onCommit={(value) => commands.askAll([{ ...only, ask: { command, label, value } }])}
          />
        </BarChip>
      )
    }
    const words = position ? percent(position.value) : only.tile.stateText.text
    return <ListedChip {...props} icon={icon} words={words} />
  }
  const words = t('dashboards.room.openOf', { count: openShades(devices), total: devices.length })
  return <ListedChip {...props} icon={Blinds} words={words} />
}

export interface RoomChipsProps {
  readonly parts: RoomParts
  readonly commands: GroupCommands
}

export function RoomChips({ parts, commands }: RoomChipsProps): ReactNode {
  const { t } = useTranslation()
  const { lamps, climates, shades } = parts
  return (
    <div className="grid h-full auto-cols-fr grid-flow-col gap-2">
      {lamps.length > 0 && (
        <LampsChip devices={lamps} commands={commands} title={t('dashboards.room.lights')} />
      )}
      {climates.length > 0 && (
        <ClimatesChip devices={climates} commands={commands} title={t('dashboards.room.climate')} />
      )}
      {shades.length > 0 && (
        <ShadesChip devices={shades} commands={commands} title={t('dashboards.room.covers')} />
      )}
    </div>
  )
}
