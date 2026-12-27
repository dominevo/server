/**
 * Where somebody is, read from the tiles of their devices. The state of such a tile says `home` for
 * every place that has a name, and for one nobody knows: only its words tell them apart. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import type { Person } from '../../data/people'
import type { TileRead } from '../../data/page-tiles'

const HOME = 'vocab:hero.sensors.presence.title.home'
const AWAY = 'vocab:hero.sensors.presence.title.away'
const NOT_KNOWN: ReadonlySet<string> = new Set(['', 'unknown', 'unavailable', '—'])

export type Whereabouts =
  /** `named` = by the name of the place, which so is known to be the home. */
  | { readonly at: 'home'; readonly named: boolean }
  | { readonly at: 'place'; readonly place: string }
  | { readonly at: 'away' }
  | { readonly at: 'unknown' }

const plain = (name: string): string => name.trim().toLocaleLowerCase()

/** `homeNames`: what the home is called. */
export function whereOf(tile: DeviceTile, homeNames: readonly string[]): Whereabouts {
  const { state, stateText } = tile
  if (state === 'offline' || state === 'unknown') return { at: 'unknown' }
  if (stateText.key === HOME) return { at: 'home', named: false }
  if (stateText.key === AWAY) return { at: 'away' }
  const place = stateText.text.trim()
  if (NOT_KNOWN.has(plain(place))) return { at: 'unknown' }
  return homeNames.some((name) => plain(name) === plain(place))
    ? { at: 'home', named: true }
    : { at: 'place', place }
}

export interface Seen {
  readonly key: string
  readonly name: string
  /** The one a press opens. */
  readonly deviceId: number
  readonly saysSince: number | null
  readonly where: Whereabouts
}

/** Of two phones the one that left was taken along; one that says nothing changes nothing. */
const RANK: Readonly<Record<Whereabouts['at'], number>> = { away: 0, place: 0, home: 1, unknown: 2 }

export type PeopleSeen =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  | { readonly status: 'ok'; readonly seen: readonly Seen[] }

/** A device the hub gives this person no tile of is left out, without a word. */
export function seenOf(
  people: readonly Person[],
  tileOf: (deviceId: number) => TileRead,
  homeNames: readonly string[],
): PeopleSeen {
  const reads = people.flatMap(({ deviceIds }) => deviceIds.map(tileOf))
  if (reads.some(({ status }) => status === 'pending')) return { status: 'pending' }
  if (reads.some(({ status }) => status === 'failed')) return { status: 'failed' }
  const seen = people.flatMap(({ key, deviceIds, saysSince }) => {
    const [first] = deviceIds
      .flatMap((deviceId) => {
        const read = tileOf(deviceId)
        if (read.status !== 'ok') return []
        return [{ deviceId, name: read.tile.name, where: whereOf(read.tile, homeNames) }]
      })
      .sort((a, b) => RANK[a.where.at] - RANK[b.where.at])
    return first ? [{ key, saysSince, ...first }] : []
  })
  return { status: 'ok', seen }
}

/**
 * How many are at home; `null` = nobody can tell. Somebody at a place with a name is out only once
 * it is known which place is the home.
 */
export function homeCount(seen: readonly Seen[], isHomeKnown: boolean): number | null {
  const home = seen.filter(({ where }) => where.at === 'home').length
  if (home > 0) return home
  const known = isHomeKnown || seen.every(({ where }) => where.at !== 'place')
  return known && seen.every(({ where }) => where.at !== 'unknown') ? 0 : null
}
