/** A chip of a page as what its pill says, from the tile of its device or from its battery. Pure. */
import type { DeviceTile, HeroTone } from '@dominevo/types'
import type { DashboardDrawnChip } from '@dominevo/types/client'
import { batteryTone } from './battery'
import { rewritten, withUnit } from './tenths'
import { alerted } from './tile-alert'

/** The charge of a device, read apart from its tile. */
export type BatteryRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** `null`: the hub has no number for this device now. */
  | { readonly status: 'ok'; readonly percent: number | null }

export interface ChipFace {
  /** A key of the icon catalogue. */
  readonly icon: string
  readonly tone: HeroTone
  /** `null`: the person chose to hide it. It is still said. */
  readonly name: string | null
  readonly title: string
  /** Never shortened. */
  readonly value: string
  /** Something to look at: the pill is filled with that colour. */
  readonly alert?: 'warning' | 'danger'
  /** Not reachable: a border and no fill. */
  readonly outline?: boolean
}

export interface ChipWords {
  readonly language: string
  readonly unknown: string
  readonly offline: string
}

/** `wait`: still being read. `null`: not drawn. */
export type ChipFaceRead = ChipFace | 'wait' | null

const isWrong = (tone: string): tone is 'warning' | 'danger' =>
  tone === 'warning' || tone === 'danger'

type Shown = Pick<ChipFace, 'icon' | 'tone' | 'value'>

function batteryShown(percent: number | null, { language, unknown }: ChipWords): Shown {
  if (percent === null) return { icon: 'battery', tone: 'muted', value: unknown }
  const tone = batteryTone(percent)
  return {
    icon: tone === 'muted' ? 'battery' : 'battery-low',
    tone,
    value: withUnit(percent, '%', language) ?? '',
  }
}

const NONE = '—'

/** Its value, else its state in words. */
function stateShown(tile: DeviceTile, { language, unknown }: ChipWords): Shown {
  const value = tile.value?.text ?? ''
  const said = value === '' || value === NONE ? tile.stateText.text : value
  const known = tile.state !== 'unknown' && said !== '' && said !== NONE
  return { icon: tile.icon, tone: tile.tone, value: known ? rewritten(said, language) : unknown }
}

/** A chip of one device; `battery` is asked only of a chip that shows it. */
export function deviceChipFace(
  chip: DashboardDrawnChip,
  read: DeviceTile,
  battery: BatteryRead,
  words: ChipWords,
): ChipFaceRead {
  const charged = chip.show === 'battery'
  if (charged && battery.status !== 'ok') return battery.status === 'pending' ? 'wait' : null
  const tile = alerted(read)
  const name = chip.nameHidden ? null : tile.name
  if (tile.state === 'offline') {
    return {
      icon: 'wifi-off',
      tone: 'muted',
      name,
      title: tile.name,
      value: words.offline,
      outline: true,
    }
  }
  const shown =
    charged && battery.status === 'ok'
      ? batteryShown(battery.percent, words)
      : stateShown(tile, words)
  return { ...shown, name, title: tile.name, ...(isWrong(shown.tone) && { alert: shown.tone }) }
}
