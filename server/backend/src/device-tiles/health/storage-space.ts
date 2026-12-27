/**
 * How full the storage is (planning#1667): the ONE calculation behind the summary and the recordings.
 *
 * Told per storage CLASS and counted per DISK: two locations of one volume share its space. Whether
 * a class needs attention is the band the storage notifications hold, never a number compared here.
 */
import {
  mayReadLocation,
  type RecordingSummaryClass,
  type StorageLocation,
  type SystemWidgetState,
} from '@dominevo/types'
import { widgetText } from './widget-text.js'

export type LocationFacts = Pick<
  StorageLocation,
  'id' | 'type' | 'mode' | 'enabled' | 'config' | 'capacity' | 'owned' | 'pressure'
>

interface Disk {
  readonly volume: string
  readonly totalBytes: number
  readonly freeBytes: number
  /** Kept free by the eviction; 0 = no floor. */
  readonly floorBytes: number
}

export interface StorageClassSpace extends RecordingSummaryClass {
  /** The band of its worst location. */
  readonly word: 'low' | 'critical' | null
  /** Equal on two classes that are on the same disks. */
  readonly disks: string
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)
const allOf = (values: readonly (number | null)[]): number | null => {
  const known = values.flatMap((value) => (value === null ? [] : [value]))
  return known.length < values.length ? null : sum(known)
}

/** The locations the system touches at all (D385). */
const inUse = (locations: readonly LocationFacts[]): readonly LocationFacts[] =>
  locations.filter(mayReadLocation)

/** `null` when the disk of one of them could not be read: a part of the space is not the space. */
function disksOf(locations: readonly LocationFacts[]): readonly Disk[] | null {
  const disks = new Map<string, Disk>()
  for (const { id, capacity, pressure } of locations) {
    if (capacity == null || capacity.totalBytes <= 0) return null
    const { totalBytes, availableBytes: freeBytes } = capacity
    const volume = capacity.volumeId ?? id
    const floorBytes = Math.max(
      (totalBytes * (pressure?.floorPercent ?? 0)) / 100,
      disks.get(volume)?.floorBytes ?? 0,
    )
    disks.set(volume, { volume, totalBytes, freeBytes, floorBytes })
  }
  return [...disks.values()]
}

const isUnread = ({ capacity }: LocationFacts): boolean =>
  capacity == null || capacity.totalBytes <= 0

export function storageClasses(
  locations: readonly LocationFacts[],
  names: ReadonlyMap<string, string>,
): readonly StorageClassSpace[] {
  const used = inUse(locations)
  return [...new Set(used.map(({ type }) => type))].map((id) =>
    classOf(
      id,
      used.filter(({ type }) => type === id),
      names.get(id) ?? id,
    ),
  )
}

function classOf(id: string, locations: readonly LocationFacts[], name: string): StorageClassSpace {
  const bands = locations.map(({ pressure }) => pressure?.band)
  const word = bands.includes('critical') ? 'critical' : bands.includes('low') ? 'low' : null
  const unread = locations.filter(isUnread).length
  const disks = disksOf(locations)
  const totalBytes = disks === null ? null : sum(disks.map((disk) => disk.totalBytes))
  const freeBytes = disks === null ? null : sum(disks.map((disk) => disk.freeBytes))
  return {
    class: id,
    name: widgetText(name),
    state: stateOf(word, unread, locations.length),
    word,
    usedPercent:
      totalBytes === null || freeBytes === null
        ? null
        : Math.round((1 - freeBytes / totalBytes) * 1_000) / 10,
    usedBytes: totalBytes === null || freeBytes === null ? null : totalBytes - freeBytes,
    freeBytes,
    totalBytes,
    heldBytes: heldBytesOf(locations),
    unread,
    disks: JSON.stringify(
      locations.map(({ id: location, capacity }) => capacity?.volumeId ?? location).toSorted(),
    ),
  }
}

function stateOf(word: string | null, unread: number, all: number): SystemWidgetState {
  if (word !== null) return 'attention'
  return unread === all ? 'unknown' : 'fine'
}

const heldBytesOf = (locations: readonly LocationFacts[]): number | null =>
  allOf(locations.map(({ owned }) => owned?.bytes ?? null))

/** The fullest first; one that could not be measured last. */
export const fullestFirst = (classes: readonly StorageClassSpace[]): readonly StorageClassSpace[] =>
  classes.toSorted((a, b) => (b.usedPercent ?? -1) - (a.usedPercent ?? -1))

/** The space of the fullest class, as both answers carry it. */
export function fullestSpace(classes: readonly StorageClassSpace[]): {
  class: string | null
  usedPercent: number | null
  freeBytes: number | null
} {
  const fullest = fullestFirst(classes)[0]
  return fullest === undefined || fullest.usedPercent === null
    ? { class: null, usedPercent: null, freeBytes: null }
    : { class: fullest.class, usedPercent: fullest.usedPercent, freeBytes: fullest.freeBytes }
}

/**
 * Bytes the classes hold, plus what may still be written on their disks without touching what the
 * eviction keeps free; `null` when a part of it was not measured.
 */
export function bytesForClasses(
  locations: readonly LocationFacts[],
  classes: readonly string[],
): number | null {
  const mine = inUse(locations).filter(({ type }) => classes.includes(type))
  const disks = mine.length === 0 ? null : disksOf(mine)
  const held = heldBytesOf(mine)
  if (disks === null || held === null) return null
  return held + sum(disks.map((disk) => Math.max(0, disk.freeBytes - disk.floorBytes)))
}
