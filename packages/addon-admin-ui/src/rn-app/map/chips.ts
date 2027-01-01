/** A chip of a page as what its line draws and what a press of it does. Pure. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardDrawnChip } from '@dominevo/types/client'
import type { KitCatalogText } from '@dominevo/viewer-kit'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { PeopleRead } from '../../dashboards/data/people'
import { batteryTone } from '../../dashboards/model/battery'
import { alerted } from '../../dashboards/model/tile-alert'
import { withUnit } from '../../dashboards/model/tenths'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { mainAction } from '../../dashboards/model/tile-controls'
import { homeCount, seenOf } from '../../dashboards/widgets/people/whereabouts'
import { mainAsk, onlyLooked } from '../commands/offered'
import type { Outcome } from '../commands/outcome'
import type { BatteryRead } from '../page/use-battery-values'
import { labelOf } from '../tiles/rules'
import type { TileTone } from '../tiles/types'
import { lineOf, statusOf, toneOfHub } from './state'

export interface ChipData {
  readonly id: string
  readonly icon: string
  readonly tone: TileTone
  /** `null`: the person chose to hide it. */
  readonly name: string | null
  /** Never shortened. */
  readonly value: string
  /** What a screen reader says: name, value and what a press does. */
  readonly spoken: string
  /** Something to look at: the chip is filled with that colour. */
  readonly alert?: 'warning' | 'danger'
  /** Not reachable: a border and no fill. */
  readonly outline?: boolean
  readonly busy?: boolean
  readonly stale?: boolean
  /** The glyph of what a press runs; absent: a press opens. */
  readonly mark?: string
}

export type ChipPress =
  | { readonly kind: 'run'; readonly deviceId: number; readonly ask: TileAsk }
  | { readonly kind: 'open'; readonly deviceId: number }
  | { readonly kind: 'list'; readonly title: string; readonly deviceIds: readonly number[] }

export interface Chip {
  readonly data: ChipData
  readonly press: ChipPress
}

/** `wait`: still being read. `null`: not drawn. */
export type ChipRead = Chip | 'wait' | null

export interface ChipWords {
  readonly text: KitCatalogText
  readonly language: string
  /** The tiles are from before. */
  readonly stale: boolean
}

export interface DeviceChipSources {
  readonly tile: TileRead
  readonly battery: BatteryRead
  readonly command: Outcome['status'] | undefined
}

const isWrong = (tone: string): tone is 'warning' | 'danger' =>
  tone === 'warning' || tone === 'danger'

interface Shown {
  readonly icon: string
  readonly tone: TileTone
  readonly value: string
}

function batteryShown(percent: number | null, { text, language }: ChipWords): Shown {
  if (percent === null) {
    return { icon: 'battery', tone: 'neutral', value: text('dashboardsApp.tile.unknown') }
  }
  const tone = batteryTone(percent)
  return {
    icon: tone === 'muted' ? 'battery' : 'battery-low',
    tone: tone === 'muted' ? 'neutral' : tone,
    value: withUnit(percent, '%', language) ?? '',
  }
}

function stateShown(tile: DeviceTile, words: ChipWords): Shown {
  return { icon: tile.icon, tone: toneOfHub(tile), value: lineOf(words, tile) }
}

export function deviceChip(
  chip: DashboardDrawnChip,
  words: ChipWords,
  sources: DeviceChipSources,
): ChipRead {
  const [deviceId] = chip.devices
  const { tile: read, battery, command } = sources
  if (deviceId === undefined || read.status === 'gone' || read.status === 'failed') return null
  if (read.status === 'pending') return 'wait'
  const tile = alerted(read.tile)
  const charged = chip.show === 'battery'
  if (charged && battery.status !== 'ok') return battery.status === 'pending' ? 'wait' : null
  const shown =
    charged && battery.status === 'ok'
      ? batteryShown(battery.percent, words)
      : stateShown(tile, words)
  const { text, stale } = words
  const offline = tile.state === 'offline'
  const still = command === undefined && !stale && statusOf(tile) === 'ok'
  const ask = still && chip.tap === 'action' && !onlyLooked(tile) ? mainAsk(tile) : null
  // A code is typed in the sheet, never carried by a press.
  const runs = ask !== null && ask.needsInput !== true && tile.primary?.needsInput !== true
  const value = command === 'failed' ? text('dashboardsApp.command.notRun') : shown.value
  const troubled = command === 'failed' || command === 'unsure'
  const alert = troubled ? 'warning' : isWrong(shown.tone) && !offline ? shown.tone : undefined
  const does = runs ? ask.label : text('dashboardsApp.chip.opens')
  return {
    data: {
      id: chip.id,
      icon: offline ? 'wifi-off' : command === 'unsure' ? 'circle-question-mark' : shown.icon,
      tone: offline ? 'neutral' : shown.tone,
      name: chip.nameHidden ? null : tile.name,
      value,
      spoken: labelOf(
        tile.name,
        value,
        stale ? text('dashboardsApp.tile.old') : undefined,
        command === 'running' ? text('dashboardsApp.command.running') : undefined,
        command === 'unsure' ? text('dashboardsApp.command.outcomeUnknown') : undefined,
        does,
      ),
      ...(alert && { alert }),
      ...(offline && { outline: true }),
      ...(command === 'running' && { busy: true }),
      ...(stale && { stale: true }),
      ...(runs && { mark: mainAction(tile)?.icon }),
    },
    press: runs ? { kind: 'run', deviceId, ask } : { kind: 'open', deviceId },
  }
}

export function peopleChip(
  chip: DashboardDrawnChip,
  words: ChipWords,
  people: PeopleRead,
  tileOf: (deviceId: number) => TileRead,
): ChipRead {
  if (people.status !== 'ok') return people.status === 'pending' ? 'wait' : null
  const read = seenOf(people.people, tileOf, people.home)
  if (read.status !== 'ok') return read.status === 'pending' ? 'wait' : null
  const { seen } = read
  const [first, ...others] = seen.map(({ deviceId }) => deviceId)
  if (first === undefined) return null
  const { text, stale } = words
  const count = homeCount(seen, people.home.isKnown)
  const value =
    count === null ? text('dashboardsApp.tile.unknown') : text('dashboardsApp.chip.home', { count })
  const title = text('dashboardsApp.chip.people')
  return {
    data: {
      id: chip.id,
      icon: 'users',
      tone: count !== null && count > 0 ? 'success' : 'neutral',
      name: chip.nameHidden ? null : title,
      value,
      spoken: labelOf(
        title,
        value,
        stale ? text('dashboardsApp.tile.old') : undefined,
        text('dashboardsApp.chip.opens'),
      ),
      ...(stale && { stale: true }),
    },
    press:
      others.length === 0
        ? { kind: 'open', deviceId: first }
        : { kind: 'list', title, deviceIds: [first, ...others] },
  }
}
