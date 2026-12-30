/**
 * What the "Complete" style shows of a device, in the order it is given room. Pure, and read off what
 * the hub offers for the device: nothing here knows a vendor, and a new control has its place by its
 * kind.
 */
import type {
  DetailControl,
  DetailFact,
  DetailOscillationAxis,
  DetailRow,
  DeviceDetail,
  DeviceHistorySeriesInfo,
  DeviceTile,
  TileRowPart,
} from '@dominevo/types'
import { movesByNumber } from '../../../detail/detail-asks'
import { type PressPart, pressesOf, stepperOf } from '../../../model/large-form'
import { unitsOf } from '../../../model/tile-controls'
import { isVolume } from '../../large/player-parts'

export type ControlOf<K extends DetailControl['kind']> = Extract<
  DetailControl,
  { readonly kind: K }
>

/** A button: one the detail lists, or one only the tile has. */
export type Press =
  | { readonly from: 'detail'; readonly control: ControlOf<'action' | 'toggle'> }
  | { readonly from: 'tile'; readonly part: PressPart }

export type CompletePart =
  /** What plays, its buttons, and its volume. */
  | { readonly type: 'playing' | 'transport' | 'volume' }
  /** The modes of an alarm. */
  | { readonly type: 'alarm' }
  /** What a house takes and gives. */
  | { readonly type: 'flow' }
  | { readonly type: 'level' | 'setpoint'; readonly control: ControlOf<'slider'> }
  | { readonly type: 'white' | 'colours' }
  | {
      readonly type: 'presses'
      readonly id: string
      /** `null` = they are the commands of the device, and need no other name. */
      readonly label: string | null
      readonly presses: readonly Press[]
      /** `timer`: they end a run that ends by itself. `options`: each is on or off. */
      readonly of: 'commands' | 'options' | 'timer'
    }
  | { readonly type: 'choice'; readonly control: ControlOf<'picker'> }
  | { readonly type: 'typed'; readonly control: ControlOf<'number' | 'text'> }
  | { readonly type: 'sweep'; readonly axis: DetailOscillationAxis }
  | { readonly type: 'facts'; readonly facts: readonly DetailFact[] }
  /** `main`: the one there is always room for. */
  | { readonly type: 'history'; readonly series: HistoryPart; readonly main: boolean }

/** `pending` and `failed`: which readings it keeps is not known. One that keeps none has no such part. */
export type HistoryPart = DeviceHistorySeriesInfo | 'pending' | 'failed'

/** The main switch of a device, at the end of its header. */
export type Power =
  | {
      readonly from: 'tile'
      readonly on: boolean
      readonly part: Extract<TileRowPart, { type: 'action' }>
    }
  | { readonly from: 'detail'; readonly on: boolean; readonly control: ControlOf<'toggle'> }

/** What a light reports of its colour, beside what the detail offers. */
export interface ColourOffer {
  readonly white: boolean
  readonly colours: boolean
}

const isAction = (one: DetailControl): one is ControlOf<'action'> => one.kind === 'action'
const isToggle = (one: DetailControl): one is ControlOf<'toggle'> => one.kind === 'toggle'
const isSlider = (one: DetailControl): one is ControlOf<'slider'> => one.kind === 'slider'
const isPicker = (one: DetailControl): one is ControlOf<'picker'> => one.kind === 'picker'
const isTyped = (one: DetailControl): one is ControlOf<'number' | 'text'> =>
  one.kind === 'number' || one.kind === 'text'

const COLOUR_ROW = 'color'
const TIMER_ROW = 'run-for'
/** The switch of an appliance is of its power, which no tile of one has. */
const POWER_TOGGLE = 'appliance-power.toggle'
/** The volume of a player and its mute, where the bar of the tile has them. */
const VOLUME_ROW = 'volume'
/** Facts a bar or a stepper already says. */
const SAID_BY_BARS: ReadonlySet<string> = new Set(['level', 'speed', 'volume', 'climate'])
/** What plays is drawn with its picture. */
const SAID_BY_PLAYER: ReadonlySet<string> = new Set(['row-now-playing', 'progress'])

type TileActionPart = Extract<TileRowPart, { type: 'action' }>
const powers = (part: PressPart): part is TileActionPart =>
  part.type === 'action' &&
  part.command.via === 'run' &&
  (part.command.action === 'turnOn' || part.command.action === 'turnOff')

/** `null` for a device without one, and while nobody knows which way it is. */
export function powerOf({ tile, rows }: DeviceDetail): Power | null {
  const [one, other] = pressesOf(tile).filter(powers)
  if (one && !other && one.command.via === 'run') {
    return { from: 'tile', on: one.command.action === 'turnOff', part: one }
  }
  const control = rows
    .flatMap(({ controls }) => controls)
    .find((each): each is ControlOf<'toggle'> => isToggle(each) && each.id === POWER_TOGGLE)
  return control && control.on !== null ? { from: 'detail', on: control.on, control } : null
}

/** A row that says and does only what the main switch does: the pump of a fountain. */
const repeatsPower = ({ status, controls }: DetailRow, tile: DeviceTile, power: Power | null) =>
  power !== null &&
  controls.length === 1 &&
  controls.every((one) => isToggle(one) && one.on === power.on) &&
  status?.text === tile.stateText.text

/** The buttons of a player are drawn as such: what is left of the row is how it plays on. */
const withoutTransport = (row: DetailRow): DetailRow =>
  row.id === 'playback' ? { ...row, controls: row.controls.filter((one) => !isAction(one)) } : row

const isPresses = (part: CompletePart, of: 'commands' | 'timer'): boolean =>
  part.type === 'presses' && part.of === of

const pressOf = (control: ControlOf<'action' | 'toggle'>): Press => ({ from: 'detail', control })

function rowPresses(row: DetailRow): readonly CompletePart[] {
  const actions = row.controls.filter(isAction)
  if (actions.length === 0) return []
  const timer = row.id === TIMER_ROW
  return [
    {
      type: 'presses',
      id: row.id,
      label: timer ? (row.status?.text ?? null) : (row.label?.text ?? null),
      presses: actions.map(pressOf),
      of: timer ? 'timer' : 'commands',
    },
  ]
}

/** What only the tile can be pressed for. A detail with buttons of its own has them all. */
function tilePresses(
  tile: DeviceTile,
  power: Power | null,
  listed: readonly CompletePart[],
): readonly CompletePart[] {
  if (listed.some((part) => isPresses(part, 'commands'))) return []
  const presses = pressesOf(tile)
    .filter((part) => part.type === 'action' && !(power?.from === 'tile' && powers(part)))
    .map((part): Press => ({ from: 'tile', part }))
  return presses.length === 0
    ? []
    : [{ type: 'presses', id: 'tile', label: null, presses, of: 'commands' }]
}

function playerParts(tile: DeviceTile): readonly CompletePart[] {
  const buttons = unitsOf(tile).some((unit) => !isVolume(unit)) || tile.remote === true
  return [
    ...(tile.state === 'playing' || tile.state === 'paused' ? [{ type: 'playing' as const }] : []),
    ...(buttons ? [{ type: 'transport' as const }] : []),
    ...(stepperOf(tile, 'level') ? [{ type: 'volume' as const }] : []),
  ]
}

function sliderPart(control: ControlOf<'slider'>): CompletePart {
  // A temperature is asked for by its steps, anything else by how far along a bar it is.
  return { type: control.unit.startsWith('°') ? 'setpoint' : 'level', control }
}

/** The state of a row that has nothing to press, as one more thing to read. */
const rowFact = (row: DetailRow): readonly DetailFact[] =>
  row.controls.length === 0 && row.status !== null
    ? [{ id: `row-${row.id}`, icon: row.icon, text: row.status, tone: 'muted' }]
    : []

function factsOf(detail: DeviceDetail, said: string, hasBar: boolean): readonly DetailFact[] {
  const { tile, facts, rows } = detail
  const head = [said, tile.stateText.text, tile.value?.text ?? '']
  const all = [...facts, ...rows.flatMap(rowFact)].filter(
    ({ id, text, icon }) =>
      !head.includes(text.text) &&
      !(hasBar && SAID_BY_BARS.has(id)) &&
      icon !== 'palette' &&
      !(tile.kind === 'media' && SAID_BY_PLAYER.has(id)),
  )
  // Two different readings can be the same number.
  return all.filter(
    ({ id, text }, at) =>
      all.findIndex((one) => one.id === id && one.text.text === text.text) === at,
  )
}

export interface PartsOptions {
  readonly colour: ColourOffer
  /** The first is the main one. */
  readonly histories: readonly HistoryPart[]
  /** The line of the header: it is not said twice. */
  readonly said: string
}

/** Everything there is of a device, the most important first. */
export function partsOf(detail: DeviceDetail, options: PartsOptions): readonly CompletePart[] {
  const { tile, oscillation = [] } = detail
  const { colour, histories, said } = options
  const isPlayer = tile.kind === 'media'
  const isAlarm = tile.kind === 'alarm'
  const power = powerOf(detail)
  const hasVolume = isPlayer && stepperOf(tile, 'level') !== undefined
  const rows = detail.rows
    .filter(
      (row) =>
        row.id !== COLOUR_ROW &&
        !(hasVolume && row.id === VOLUME_ROW) &&
        !(isAlarm && row.controls.every(isAction)) &&
        !repeatsPower(row, tile, power),
    )
    .map((row) => (isPlayer ? withoutTransport(row) : row))
  const controls = rows.flatMap((row) => row.controls)
  // What is moved by its buttons only says where it is in its header and its history.
  const moves = movesByNumber(tile)
  const bars = moves ? controls.filter(isSlider).map(sliderPart) : []
  const listed = isAlarm ? [] : rows.flatMap(rowPresses)
  const own = isPlayer || isAlarm ? [] : tilePresses(tile, power, listed)
  const pickers = controls.filter(isPicker).map((control) => ({ type: 'choice', control }) as const)
  const isMode = ({ control }: { readonly control: ControlOf<'picker'> }): boolean =>
    control.id.endsWith('.mode')
  const toggles = controls.filter(
    (one): one is ControlOf<'toggle'> =>
      isToggle(one) && !(power?.from === 'detail' && power.control.id === one.id),
  )
  const hasBar = bars.length > 0 || hasVolume
  const facts = factsOf(detail, said, hasBar)
  const [main, ...others] = histories
  return [
    ...(isPlayer ? playerParts(tile) : []),
    ...(isAlarm ? [{ type: 'alarm' as const }] : []),
    ...(tile.kind === 'energy' ? [{ type: 'flow' as const }] : []),
    ...bars,
    ...(colour.white ? [{ type: 'white' as const }] : []),
    ...(colour.colours ? [{ type: 'colours' as const }] : []),
    ...[...listed, ...own].filter((part) => isPresses(part, 'commands')),
    ...pickers.filter(isMode),
    ...(main === undefined ? [] : [{ type: 'history' as const, series: main, main: true }]),
    ...pickers.filter((one) => !isMode(one)),
    ...(toggles.length === 0
      ? []
      : [
          {
            type: 'presses' as const,
            id: 'toggles',
            label: null,
            presses: toggles.map(pressOf),
            of: 'options' as const,
          },
        ]),
    ...listed.filter((part) => isPresses(part, 'timer')),
    ...oscillation.map((axis) => ({ type: 'sweep' as const, axis })),
    ...controls.filter(isTyped).map((control) => ({ type: 'typed' as const, control })),
    ...(facts.length === 0 ? [] : [{ type: 'facts' as const, facts }]),
    ...others.map((series) => ({ type: 'history' as const, series, main: false })),
  ]
}

/** What identifies a part among those of its device. */
export function partKey(part: CompletePart): string {
  switch (part.type) {
    case 'level':
    case 'setpoint':
    case 'choice':
    case 'typed':
      return part.control.id
    case 'presses':
      return `presses-${part.id}`
    case 'sweep':
      return `sweep-${part.axis.axis}`
    case 'history':
      return `history-${typeof part.series === 'string' ? part.series : part.series.key}`
    default:
      return part.type
  }
}
