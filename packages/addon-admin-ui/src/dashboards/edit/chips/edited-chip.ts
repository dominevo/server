/**
 * A quick chip while it is edited: the choices of its dialog, what a dashboard stores of them, and
 * what the editor draws of it without reading anything more than the tiles of the page. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import {
  chipOf,
  type DashboardChip,
  type DashboardChipShow,
  type DashboardChipSource,
  type DashboardChipTap,
} from '@dominevo/types/client'
import { type ChipFace, type ChipWords, deviceChipFace } from '../../model/chip-face'
import { mainAction } from '../../model/tile-controls'

export interface ChipDraft {
  readonly source: DashboardChipSource
  readonly deviceId: number | undefined
  /** The devices that say where somebody is. */
  readonly people: readonly number[]
  readonly show: DashboardChipShow
  readonly nameHidden: boolean
  /** `undefined`: the person has not chosen, and it follows the device ({@link tapOf}). */
  readonly tap: DashboardChipTap | undefined
}

/** `null`: a new one, of a device. */
export function chipDraftOf(chip: DashboardChip | null): ChipDraft {
  const drawn = chip && chipOf(chip)
  if (!drawn) {
    return {
      source: 'device',
      deviceId: undefined,
      people: [],
      show: 'state',
      nameHidden: false,
      tap: undefined,
    }
  }
  const { source, devices, show, nameHidden, tap } = drawn
  return {
    source,
    deviceId: source === 'device' ? devices[0] : undefined,
    people: source === 'people' ? devices : [],
    show,
    nameHidden,
    tap,
  }
}

export const isComplete = ({ source, deviceId, people }: ChipDraft): boolean =>
  source === 'device' ? deviceId !== undefined : people.length > 0

/**
 * What a press does. A device with nothing to run, or whose tile is not read, is opened. Until the
 * person chooses, a press runs a light, a scene or a robot, and opens what lets somebody in or guards
 * the house: a lock, an alarm, a garage, a gate, a door.
 */
export function tapOf(draft: ChipDraft, tile: DeviceTile | null): DashboardChipTap {
  if (draft.source !== 'device' || tile === null || mainAction(tile) === null) return 'details'
  return draft.tap ?? (tile.guarded ? 'details' : 'action')
}

type Field = 'show' | 'name' | 'tap'

/**
 * What is stored of the choices. A default is not stored, and a choice nobody changed stays as it is
 * stored: a newer version may have written a value this one reads as absent. A press that runs is
 * stored only for a device that has something to run: it lets everybody the dashboard is shared with
 * command that device. `tile` is the tile of the device of the draft, `null` while it is not read.
 */
export function storedChip(
  id: string,
  start: DashboardChip | null,
  draft: ChipDraft,
  tile: DeviceTile | null,
): DashboardChip {
  const first = chipDraftOf(start)
  const ofDevice = draft.source === 'device'
  const devices = ofDevice
    ? draft.deviceId === undefined
      ? []
      : [draft.deviceId]
    : [...draft.people]
  const chosen: Readonly<Record<Field, string | undefined>> = {
    show: draft.show === 'state' ? undefined : draft.show,
    name: draft.nameHidden ? 'hidden' : undefined,
    tap: tapOf(draft, tile) === 'action' ? 'action' : undefined,
  }
  const same: Readonly<Record<Field, boolean>> = {
    show: draft.show === first.show,
    name: draft.nameHidden === first.nameHidden,
    // Of the device it was stored for: another one may have nothing to run.
    tap: draft.tap === first.tap && draft.deviceId === first.deviceId,
  }
  const { show: _show, name: _name, tap: _tap, ...others } = start ?? { id }
  const kept = (field: Field): string | undefined => {
    // Only a chip of a device shows one of its values and runs something.
    if (!ofDevice && field !== 'name') return undefined
    return start && same[field] && start.source === draft.source ? start[field] : chosen[field]
  }
  const [show, name, tap] = [kept('show'), kept('name'), kept('tap')]
  return {
    ...others,
    id,
    source: draft.source,
    devices,
    ...(show !== undefined && { show }),
    ...(name !== undefined && { name }),
    ...(tap !== undefined && { tap }),
  }
}

/** One place back or forward; the same list when it is at that end. */
export function movedChip(
  chips: readonly DashboardChip[],
  id: string,
  by: -1 | 1,
): readonly DashboardChip[] {
  const from = chips.findIndex((chip) => chip.id === id)
  const to = from + by
  const [moved, other] = [chips[from], chips[to]]
  if (!moved || !other) return chips
  return chips.map((chip, at) => (at === from ? other : at === to ? moved : chip))
}

/** A copy beside the one it is of, with everything that one stores. */
export const copiedChip = (
  chips: readonly DashboardChip[],
  id: string,
  copyId: string,
): readonly DashboardChip[] =>
  chips.flatMap((chip) => (chip.id === id ? [chip, { ...chip, id: copyId }] : [chip]))

export interface EditedChipWords extends ChipWords {
  readonly unknownChip: string
  readonly missing: string
  readonly battery: string
  readonly people: string
  readonly peopleCount: (count: number) => string
}

const blank = (name: string): ChipFace => ({
  icon: 'circle-help',
  tone: 'muted',
  name,
  title: name,
  value: '',
  outline: true,
})

/** `tileOf` answers `null` for a device whose tile is not there. */
export function editedChipFace(
  chip: DashboardChip,
  tileOf: (deviceId: number) => DeviceTile | null,
  words: EditedChipWords,
): ChipFace {
  const drawn = chipOf(chip)
  if (!drawn) return blank(words.unknownChip)
  if (drawn.source === 'people') {
    return {
      icon: 'users',
      tone: 'muted',
      name: drawn.nameHidden ? null : words.people,
      title: words.people,
      value: words.peopleCount(drawn.devices.length),
    }
  }
  const [deviceId] = drawn.devices
  const tile = deviceId === undefined ? null : tileOf(deviceId)
  if (!tile) return blank(words.missing)
  const name = drawn.nameHidden ? null : tile.name
  if (drawn.show === 'battery') {
    return { icon: 'battery', tone: 'muted', name, title: tile.name, value: words.battery }
  }
  const face = deviceChipFace(drawn, tile, { status: 'pending' }, words)
  return face === null || face === 'wait' ? blank(words.missing) : face
}
