/**
 * Where somebody is, read from the tiles of their devices. The state of such a tile says `home` for
 * every place that has a name, and for one nobody knows: only its words tell them apart. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import { HOME_STATE, isNamed } from '../../data/home-words'
import type { HomePlace, Person } from '../../data/people'
import type { TileRead } from '../../data/page-tiles'

const HOME = 'vocab:hero.sensors.presence.title.home'
const AWAY = 'vocab:hero.sensors.presence.title.away'
const NOT_KNOWN: ReadonlySet<string> = new Set(['', 'unknown', 'unavailable', '—'])

export type Whereabouts =
  | { readonly at: 'home' }
  | { readonly at: 'place'; readonly place: string }
  | { readonly at: 'away' }
  | { readonly at: 'unknown' }

/**
 * A phone away is in none of the places somebody drew: it may be at home all the same while the home
 * is not one of them. A tracker says by itself that somebody left.
 */
export function whereOf(tile: DeviceTile, home: HomePlace, byPhone: boolean): Whereabouts {
  const { state, stateText } = tile
  if (state === 'offline' || state === 'unknown') return { at: 'unknown' }
  if (stateText.key === AWAY) return { at: byPhone && !home.isKnown ? 'unknown' : 'away' }
  const place = stateText.text.trim()
  if (stateText.key === HOME) {
    // Of a phone it is the name of a place like any other.
    return byPhone && !isNamed(HOME_STATE, home.names) ? { at: 'place', place } : { at: 'home' }
  }
  if (NOT_KNOWN.has(place.toLocaleLowerCase())) return { at: 'unknown' }
  return isNamed(place, home.names) ? { at: 'home' } : { at: 'place', place }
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
  home: HomePlace,
): PeopleSeen {
  const reads = people.flatMap(({ deviceIds }) => deviceIds.map(tileOf))
  if (reads.some(({ status }) => status === 'pending')) return { status: 'pending' }
  if (reads.some(({ status }) => status === 'failed')) return { status: 'failed' }
  const seen = people.flatMap(({ key, deviceIds, saysSince, byPhone }) => {
    const [first] = deviceIds
      .flatMap((deviceId) => {
        const read = tileOf(deviceId)
        if (read.status !== 'ok') return []
        const { tile } = read
        return [{ deviceId, name: tile.name, where: whereOf(tile, home, byPhone) }]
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
