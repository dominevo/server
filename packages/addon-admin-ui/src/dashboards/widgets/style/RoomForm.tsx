/** A room with a style: how it is, and its lights, climate and covers, each of which opens its list. */
import type { DashboardWidget } from '@dominevo/types/client'
import { Blinds, Flame, Lightbulb } from 'lucide-react'
import { type ReactNode, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../../model/layout'
import { secondaryOf } from '../large/large-form'
import { litFill } from '../large/Pad'
import { Chip, type ChipProps } from '../room/Chip'
import { lampsSummary } from '../room/lamps'
import { OfRoom, type ReadRoom } from '../room/OfRoom'
import { lampsFill } from '../room/PowerPad'
import { openShades, type RoomParts, roomPartsOf, targetsOf } from '../room/room-parts'
import { isSilent, type RoomDevice } from '../room/room-tiles'
import { useRoomText } from '../room/room-words'
import { RoomList } from '../room/RoomList'
import { ControlsHidden } from '../TileCard'
import { IconTile, type IconTileProps, TONE_FILL, useIcon } from '../TileFrame'
import { tenths, withUnit } from '../tenths'
import { textSetting } from '../widget-props'
import { Header } from './parts'
import { RoomPress } from './RoomPress'
import { SimpleView } from './SimpleTile'

const WIDE = 4
/** From here each kind also has its name. */
const NAMED = 6

export interface RoomFormProps {
  readonly widget: DashboardWidget
  readonly size: GridSize
  readonly drawnIn: 'simple' | 'control'
}

interface KindChipProps extends Pick<ChipProps, 'icon' | 'words' | 'fill'> {
  readonly title: string
  readonly devices: readonly RoomDevice[]
  /** The same as `words`, whole, for a screen reader. */
  readonly spoken: string
  readonly size: GridSize
}

function KindChip({ title, devices, words, spoken, size, ...chip }: KindChipProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const unknown = devices.every(({ tile }) => isSilent(tile))
  const narrow = size.w < WIDE || size.h === 1
  const silent = t('dashboards.room.noAnswer')
  return (
    <>
      <Chip
        {...chip}
        label={title}
        words={unknown ? (narrow ? '—' : silent) : words}
        spoken={unknown ? silent : spoken}
        about={size.w >= NAMED ? title : undefined}
        tight={narrow}
        unknown={unknown}
        onPress={() => setOpen(true)}
      />
      {open && <RoomList title={title} devices={devices} onClose={() => setOpen(false)} />}
    </>
  )
}

interface KindsProps {
  readonly parts: RoomParts
  readonly size: GridSize
}

function Kinds({ parts, size }: KindsProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { lamps, climates, shades } = parts
  const narrow = size.w < WIDE || size.h === 1
  const { on } = lampsSummary(lamps)
  const lit = t('dashboards.room.on', { count: on })
  const targets = targetsOf(climates)
  const degrees = (value: number): string => withUnit(value, '°', i18n.language)
  const target =
    targets === null
      ? '—'
      : targets.low === targets.high
        ? degrees(targets.low)
        : `${degrees(targets.low)} – ${degrees(targets.high)}`
  const [shade, ...others] = shades
  const position = shade && others.length === 0 ? secondaryOf(shade.tile, 'position') : undefined
  const opened = { count: openShades(shades), total: shades.length }
  const isOpen = position
    ? withUnit(position.value, '%', i18n.language)
    : shade && others.length === 0
      ? shade.tile.stateText.text
      : t('dashboards.room.openOf', opened)
  return (
    <div className="grid h-full min-w-0 flex-1 auto-cols-fr grid-flow-col gap-1.5">
      {lamps.length > 0 && (
        <KindChip
          title={t('dashboards.room.lights')}
          devices={lamps}
          icon={Lightbulb}
          words={narrow ? String(on) : lit}
          spoken={lit}
          fill={lampsFill(lamps)}
          size={size}
        />
      )}
      {climates.length > 0 && (
        <KindChip
          title={t('dashboards.room.climate')}
          devices={climates}
          icon={Flame}
          words={narrow ? target.replace('° – ', '–') : target}
          spoken={target}
          fill={climates.map(({ tile }) => litFill(tile)).find((one) => one !== undefined)}
          size={size}
        />
      )}
      {shades.length > 0 && (
        <KindChip
          title={t('dashboards.room.covers')}
          devices={shades}
          icon={Blinds}
          words={narrow && others.length > 0 ? t('dashboards.room.outOf', opened) : isOpen}
          spoken={isOpen}
          size={size}
        />
      )}
    </div>
  )
}

interface FormProps extends KindsProps {
  readonly name: string
  readonly nameHidden: boolean
  readonly unread: number
  readonly iconAt: (size: IconTileProps['size']) => ReactNode
}

function RoomControls(props: FormProps): ReactNode {
  const { parts, size, name, nameHidden, unread, iconAt } = props
  const { t } = useTranslation()
  const hidden = useContext(ControlsHidden)
  const roomText = useRoomText()
  const { lamps, climates, shades } = parts
  const isEmpty = lamps.length + climates.length + shades.length === 0
  // Where it is narrow there is no room for the doors and the windows.
  const narrow = size.w < WIDE || size.h === 1
  const text = roomText(narrow ? { ...parts, open: 0 } : parts, unread)
  const body = hidden ? null : isEmpty ? (
    <p className="text-xs text-foreground-muted">{t('dashboards.room.noControls')}</p>
  ) : (
    <Kinds parts={parts} size={size} />
  )
  const header = (icon: ReactNode): ReactNode => (
    <Header wrap control={{ icon, name, nameHidden, line: text, problem: null }} />
  )
  if (size.h === 1) {
    return (
      <div data-look="plain" className="flex h-full items-center gap-3 bg-surface p-3">
        <div className="w-24 shrink-0">{header(null)}</div>
        <div className="flex h-full min-w-0 flex-1 items-center">{body}</div>
      </div>
    )
  }
  return (
    <div data-look="plain" className="flex h-full flex-col gap-3 bg-surface p-3">
      {header(iconAt('small'))}
      <div className="flex min-h-0 flex-1">{body}</div>
    </div>
  )
}

function SimpleRoom({ parts, size, name, nameHidden, unread, iconAt }: FormProps): ReactNode {
  const { t } = useTranslation()
  const roomText = useRoomText()
  const { temperature, lamps } = parts
  const { on, silent, total } = lampsSummary(lamps)
  // Lights of which none answers are neither on nor off: that is said beside.
  const lights = (key: string): string | null =>
    total === silent
      ? null
      : on === 0
        ? t('dashboards.room.lightsOff')
        : t(`dashboards.room.${key}`, { count: on })
  const said = (...words: readonly (string | null)[]): string =>
    words.filter((one) => one !== null && one !== '').join(', ')
  const others = roomText({ ...parts, temperature: null }, unread)
  const whole = said(temperature, lights('lightsLit'), others)
  const few = said(temperature, lights('lightsFew')) || others
  const rest = said(lights('lightsLit'), others)
  return (
    <SimpleView
      state="plain"
      texts={
        size.w === 1
          ? { short: whole, line: whole, rest: '', cell: temperature ?? lights('lightsFew') ?? '—' }
          : { short: temperature ?? '', line: few, rest }
      }
      {...(temperature === null && { trailing: null })}
      icon={iconAt}
      name={name}
      nameHidden={nameHidden}
      size={size}
      oneCell="value"
      wrap
    />
  )
}

function RoomOf({ widget, size, drawnIn, room, devices, unread }: RoomFormProps & ReadRoom) {
  const { i18n } = useTranslation()
  const { look } = widget
  const icon = useIcon(look?.icon, room.icon, 'house')
  const parts = roomPartsOf(devices, (value) => tenths(value, i18n.language))
  const name = textSetting(widget, 'title') ?? room.name
  const Form = drawnIn === 'simple' || size.w === 1 ? SimpleRoom : RoomControls
  return (
    <RoomPress widget={widget} name={name} devices={devices}>
      {() => (
        <Form
          parts={parts}
          size={size}
          name={name}
          nameHidden={look?.title === 'hidden'}
          unread={unread}
          iconAt={(iconSize) => (
            <IconTile icon={icon} className={TONE_FILL[look?.accent ?? 'muted']} size={iconSize} />
          )}
        />
      )}
    </RoomPress>
  )
}

export const RoomForm = (props: RoomFormProps): ReactNode => (
  <OfRoom widget={props.widget} size={props.size}>
    {(read) => <RoomOf {...props} {...read} />}
  </OfRoom>
)
