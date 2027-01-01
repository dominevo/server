/** A widget with a style: what its device is chooses the form, its size how much of it there is. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget, DashboardWidgetLook } from '@dominevo/types/client'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../contexts/auth-context'
import { pressesOf } from '../../model/large-form'
import type { GridSize } from '../../model/layout'
import { isSilent } from '../../model/room-tiles'
import {
  type DrawnStyle,
  drawnStyleOf,
  fittingStyle,
  ownSubjectOf,
  type StyleSubject,
} from '../../model/style-sizes'
import { drawnSubjectOf, widgetSubjectOf } from '../../model/style-subject'
import { mainAction, unitsOf } from '../../model/tile-controls'
import { CameraWidget } from '../CameraWidget'
import { WholeCard } from '../DeviceCardWidget'
import { askAction } from '../large/Pad'
import { useSecondReading } from '../ReadingLine'
import { TileCard, TileOfDevice } from '../TileCard'
import { TONE_FILL, useIcon } from '../TileFrame'
import { isLit, TileIcon } from '../TileIcon'
import { WideLinks } from '../TileLink'
import { UNKNOWN_WORD, unknownWordAt } from '../unknown-word'
import { useTileCommands } from '../use-tile-commands'
import { type SizedWidgetProps, textSetting } from '../widget-props'
import { AlarmForm } from './AlarmForm'
import { CoverForm, FanForm, LightForm } from './BarForms'
import { BatteryForm } from './BatteryForms'
import { ButtonsForm } from './ButtonsForm'
import { CellFace } from './CellFace'
import { ChartForm } from './ChartForm'
import { ClimateForm } from './ClimateForm'
import { chartDeviceOf } from './chart-device'
import { CompleteForm } from './complete/CompleteForm'
import { wholeCardOf } from './complete/whole-card-kinds'
import type { ControlProps } from './control-props'
import { EnergyForm } from './EnergyForm'
import { PictureForm } from './PictureForm'
import { PlayerForm } from './PlayerForm'
import { Header } from './parts'
import { RemoteForm } from './RemoteForm'
import { RoomForm } from './RoomForm'
import { RoomLightsForm } from './RoomLightsForm'
import { SimpleTile } from './SimpleTile'
import { simpleTextsOf } from './simple-texts'
import { WeatherForm } from './WeatherForm'
import { WholeButton } from './WholeButton'

/** The ones with one thing to do: one cell is a button. */
const WHOLE: ReadonlySet<StyleSubject> = new Set(['light', 'lamp', 'fan', 'lock', 'scene', 'alarm'])

/** The least cells for the modes of an alarm in one row. */
const MODES_W = 4

const isGuarded = (subject: StyleSubject): boolean => subject === 'lock' || subject === 'alarm'

const SCENE_KINDS: Readonly<Record<string, string>> = {
  scene: 'dashboards.tile.kind.scene',
  script: 'dashboards.tile.kind.script',
}

/** Ready or never reported, a scene has no state to tell: the line says what it is. */
const isAtRest = ({ state }: DeviceTile): boolean => state === 'ready' || state === 'unknown'

interface FormProps extends ControlProps {
  readonly subject: StyleSubject
  /** With its picture, and not only its controls. */
  readonly picture: boolean
  /** In the remote style: what is drawn where its size or its device has no key. */
  readonly remote?: ReactNode
}

/** One cell: the icon of what it is and the word for it, on the colour of its state. */
function CellForm({ subject, tile, commands, name, value, problem }: FormProps): ReactNode {
  const action = mainAction(tile)
  const Icon = useIcon(subject === 'lock' || subject === 'scene' ? tile.icon : action?.icon)
  if (!action) return null
  const words = subject === 'scene' ? name : isGuarded(subject) ? action.label.text : value
  return (
    <WholeButton
      label={`${name}: ${action.label.text}`}
      fill={isLit(tile) ? TONE_FILL[tile.tone] : undefined}
      disabled={commands.blocked}
      onPress={() => askAction(commands, tile, action)}
      className="flex-col items-center justify-center gap-1.5 p-1.5"
    >
      <CellFace icon={Icon} words={words} problem={problem} />
    </WholeButton>
  )
}

/**
 * The whole of a scene in one row runs it: there is nothing else to press. While it runs, and for who
 * may only look, the hub offers nothing: what it is and how it is stays, without a button.
 */
function SceneStrip(props: ControlProps): ReactNode {
  const { t } = useTranslation()
  const { tile, commands, name, line, look } = props
  const action = mainAction(tile)
  if (!action) {
    return (
      <div data-look={look} className="flex h-full items-center bg-surface p-3">
        <Header control={props} />
      </div>
    )
  }
  const told = isAtRest(tile) ? t('dashboards.style.tapToRun', { kind: line }) : line
  return (
    <WholeButton
      label={`${name}: ${action.label.text}`}
      disabled={commands.blocked}
      onPress={() => askAction(commands, tile, action)}
      className="items-center p-3 text-left"
    >
      <Header control={{ ...props, line: told }} />
    </WholeButton>
  )
}

function ControlForm(props: FormProps): ReactNode {
  const { subject, size, picture, remote } = props
  if (remote !== undefined) return <RemoteForm {...props} fallback={remote} />
  if (size.w === 1) return <CellForm {...props} />
  if (picture) return <PictureForm {...props} />
  switch (subject) {
    case 'light':
      return <LightForm {...props} />
    case 'fan':
      return <FanForm {...props} />
    case 'cover':
      return <CoverForm {...props} />
    case 'climate':
      return <ClimateForm {...props} />
    case 'alarm':
      return <AlarmForm {...props} />
    case 'player':
      return <PlayerForm {...props} />
    case 'scene':
      return size.h === 1 || pressesOf(props.tile).length === 0 ? (
        <SceneStrip {...props} />
      ) : (
        <ButtonsForm {...props} />
      )
    default:
      return <ButtonsForm {...props} />
  }
}

interface StyledTileProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

interface ControlTileProps extends StyledTileProps {
  readonly subject: StyleSubject
  readonly picture?: boolean
  readonly remote?: ReactNode
}

function ControlTile(props: ControlTileProps): ReactNode {
  const { deviceId, tile, title, look, size, subject, picture = false, remote } = props
  const { t, i18n } = useTranslation()
  const commands = useTileCommands(deviceId, tile)
  const unknown = subject !== 'scene' && tile.state === 'unknown'
  const texts = simpleTextsOf(tile, {
    language: i18n.language,
    now: (value) => value,
    playing: t('dashboards.style.playing'),
    playingCell: t('dashboards.style.playingCell'),
    online: t('dashboards.style.online'),
  })
  const isScene = subject === 'scene'
  const kind = t(SCENE_KINDS[tile.role] ?? 'dashboards.tile.kind.button')
  const said = isScene && isAtRest(tile) ? { line: kind, short: kind } : texts
  return (
    <ControlForm
      // What an unknown one offers is buttons, and not the form of what it is.
      subject={unknown ? 'buttons' : subject}
      picture={picture}
      {...(remote !== undefined && { remote })}
      deviceId={deviceId}
      tile={tile}
      commands={commands}
      size={size}
      look={unknown ? 'unknown' : isLit(tile) ? 'lit' : 'plain'}
      icon={
        <TileIcon
          tile={tile}
          look={look}
          unknown={unknown}
          size={isScene && size.h === 1 ? 'large' : 'small'}
        />
      }
      name={title ?? tile.name}
      nameHidden={look?.title === 'hidden'}
      line={unknown ? t(unknownWordAt(size.w)) : said.line}
      value={unknown ? t(UNKNOWN_WORD) : said.short}
      problem={commands.problem}
    />
  )
}

interface StyledProps extends StyledTileProps {
  readonly widget: DashboardWidget
  readonly drawnIn: DrawnStyle
  readonly oneCell: 'value' | 'name'
}

/** Whether what is drawn is its battery: a tile that is all a battery says that itself. */
const isOfBattery = (
  { widgetId }: DashboardWidget,
  subject: StyleSubject,
  style: DrawnStyle,
): boolean => subject === 'battery' && (widgetId === 'battery' || style === 'chart')

function Styled({ widget, drawnIn, oneCell, ...props }: StyledProps): ReactNode {
  const { tile, deviceId, title, look, size } = props
  const isAdmin = useAuth().user?.isAdmin === true
  const subject = widgetSubjectOf(widget, tile)
  const style = fittingStyle(subject, drawnIn)
  const reading = useSecondReading(widget, tile, size)
  if (style === 'full') {
    // The controls are read for administrators only; everyone else has the detail in its place.
    const whole = isAdmin ? wholeCardOf(tile, deviceId) : deviceId
    const Form = whole === null ? CompleteForm : WholeCard
    return (
      // It is large enough for its links to be as large as their words.
      <WideLinks.Provider value={false}>
        <Form deviceId={whole ?? deviceId} tile={tile} title={title} look={look} size={size} />
      </WideLinks.Provider>
    )
  }
  const name = title ?? tile.name
  const simple = (
    <SimpleTile
      tile={tile}
      name={name}
      look={look}
      size={size}
      // A scene is known by its name, also in the cell of one that cannot be run now.
      oneCell={subject === 'scene' ? 'name' : oneCell}
      opensCard={widget.tap === undefined || widget.tap.kind === 'device'}
      reading={reading}
    />
  )
  if (
    tile.state !== 'offline' &&
    (style === 'simple' || style === 'chart') &&
    isOfBattery(widget, subject, style)
  ) {
    return (
      <BatteryForm
        deviceId={deviceId}
        name={name}
        look={look}
        size={size}
        drawnIn={style}
        oneCell={oneCell}
      />
    )
  }
  if (subject === 'energy' && tile.state !== 'offline') {
    return (
      <EnergyForm
        deviceId={deviceId}
        tile={tile}
        name={name}
        look={look}
        size={size}
        drawnIn={style === 'chart' ? style : 'simple'}
      />
    )
  }
  if (style === 'simple') return simple
  if (style === 'remote') {
    // The keys are of a remote this device has, and of one that is there.
    if (tile.remote !== true || tile.state === 'offline') return simple
    return <ControlTile {...props} subject="player" remote={simple} />
  }
  if (style === 'chart' && size.w > 1 && tile.state !== 'offline') {
    return (
      <ChartForm
        tile={tile}
        deviceId={chartDeviceOf(widget, tile) ?? deviceId}
        seriesKey={textSetting(widget, 'series')}
        name={name}
        look={look}
        size={size}
      />
    )
  }
  const silent = isSilent(tile) && subject !== 'scene'
  if (size.w === 1) {
    const action = silent || !WHOLE.has(subject) ? null : mainAction(tile)
    // A code is typed in the card, which a tap on the simple one opens.
    return action === null || action.needsInput ? (
      simple
    ) : (
      <ControlTile {...props} subject={subject} />
    )
  }
  const plain = <TileCard deviceId={deviceId} tile={tile} title={title} look={look} size={size} />
  if (tile.state === 'offline') return size.h === 1 ? simple : plain
  // Nobody knows its state, and the hub still offers both ways: they are its buttons.
  if (silent)
    return pressesOf(tile).length > 0 ? <ControlTile {...props} subject="buttons" /> : plain
  // In one row there is no room for a picture: its controls are.
  if (style === 'image' && size.h > 1) return <ControlTile {...props} subject={subject} picture />
  const drawn = drawnSubjectOf(tile)
  // It has commands that no form holds, such as a thermostat that says only on and off: it keeps them.
  if (drawn === null) return unitsOf(tile).length === 0 ? simple : plain
  // Its modes do not fit there: it was put on the page with a room, at the size of the others.
  if (drawn === 'alarm' && size.h === 1 && size.w < MODES_W) return plain
  return <ControlTile {...props} subject={drawn} />
}

/** The picture of a camera: a press on it is its own. */
export const isCameraView = (widget: DashboardWidget): boolean =>
  widget.widgetId === 'camera' && drawnStyleOf(widget) === 'image'

/** The widgets of no device. */
type HouseSubject = Extract<StyleSubject, 'weather' | 'room' | 'lamps'>
const isOfHouse = (subject: StyleSubject | null): subject is HouseSubject =>
  subject === 'weather' || subject === 'room' || subject === 'lamps'

interface OfHouseProps extends SizedWidgetProps {
  readonly subject: HouseSubject
}

function OfHouse({ subject, widget, size }: OfHouseProps): ReactNode {
  const style = fittingStyle(subject, drawnStyleOf(widget) ?? 'simple')
  if (subject === 'weather')
    return (
      <WeatherForm widget={widget} size={size} drawnIn={style === 'chart' ? style : 'simple'} />
    )
  const Form = subject === 'room' ? RoomForm : RoomLightsForm
  return <Form widget={widget} size={size} drawnIn={style === 'control' ? style : 'simple'} />
}

export function StyledWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const title = textSetting(widget, 'title')
  const style = drawnStyleOf(widget) ?? 'simple'
  // The still, the live view and what a press does are those of a camera without a style.
  if (isCameraView(widget)) return <CameraWidget widget={widget} />
  const own = ownSubjectOf(widget)
  if (isOfHouse(own)) {
    return (
      <WideLinks.Provider value={true}>
        <OfHouse subject={own} widget={widget} size={size} />
      </WideLinks.Provider>
    )
  }
  const oneCell = textSetting(widget, 'line') === 'name' ? 'name' : 'value'
  return (
    <WideLinks.Provider value={true}>
      <TileOfDevice
        deviceId={widget.devices[0]}
        title={title}
        compact={size.w === 1 ? oneCell : undefined}
      >
        {(tile, deviceId) => (
          <Styled
            widget={widget}
            deviceId={deviceId}
            tile={tile}
            title={title}
            look={widget.look}
            size={size}
            drawnIn={style}
            oneCell={oneCell}
          />
        )}
      </TileOfDevice>
    </WideLinks.Provider>
  )
}
