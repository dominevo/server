/**
 * What a device's position adds to its hero: the Where row of a personal device (planning#1383).
 *
 * The fix itself is drawn on the map; the hero says it in words, from the device's stays
 * (`personal-device-app.getMovement`, handed in through the context): the address of the stay it is
 * at, or "Moving · from <address>, 5 min ago" while it is between two. A stay's address is read
 * through its state, never from `address` alone: `pending` is a lookup still running, and `none`,
 * `off` and `failed` are an unknown location, never a missing line (D393). Nothing asked or
 * nothing answered adds no row.
 */
import { LocationStatusSchema } from '../../capabilities/location.cap.js'
import type { PersonalDeviceMovement, Stay } from '../../capabilities/personal-device-app.cap.js'
import { contribution, elapsedText, row } from './hero-contribution-kit.js'
import { type Draft, type HeroPhrase, heroPhrase, heroValue } from './hero-draft.js'
import type { HeroRow } from './hero-model.js'

const UNKNOWN_LOCATION: HeroPhrase = heroPhrase('location.where.unknown', 'Unknown location')
const LOCATING: HeroPhrase = heroPhrase('location.where.locating', 'Locating address…')

/** A stay's address as the hero says it. */
export function stayAddressPhrase(stay: Stay): HeroPhrase {
  switch (stay.addressState) {
    case 'found':
      return stay.address === undefined ? UNKNOWN_LOCATION : heroValue(stay.address.displayName)
    case 'pending':
      return LOCATING
    case 'none':
    case 'off':
    case 'failed':
      return UNKNOWN_LOCATION
  }
}

/** What the Where row says for a movement; `null` = the device has no known position. */
export function wherePhrase(movement: PersonalDeviceMovement, now: number): HeroPhrase | null {
  switch (movement.state) {
    case 'unknown':
      return null
    case 'at-stay':
      return stayAddressPhrase(movement.stay)
    case 'moving': {
      const ago = movement.sinceMs === null ? null : elapsedText(movement.sinceMs, now)
      const from = movement.fromStay
      if (from !== null && from.addressState === 'found' && from.address !== undefined) {
        const place = heroValue(from.address.displayName)
        return ago === null
          ? heroPhrase('location.where.movingFrom', 'Moving · from {place}', {
              place,
            })
          : heroPhrase('location.where.movingFromAgo', 'Moving · from {place}, {ago}', {
              place,
              ago,
            })
      }
      return ago === null
        ? heroPhrase('location.where.moving', 'Moving')
        : heroPhrase('location.where.movingAgo', 'Moving · left {ago}', {
            ago,
          })
    }
  }
}

export function whereRow(movement: PersonalDeviceMovement, now: number): Draft<HeroRow> | null {
  const phrase = wherePhrase(movement, now)
  return phrase === null ? null : row('where', 'map-pin', phrase)
}

export const LOCATION_CONTRIBUTION = contribution(
  'location',
  LocationStatusSchema,
  (_slice, ctx) => {
    if (ctx.movement === undefined) return {}
    const where = whereRow(ctx.movement, ctx.now)
    return where === null ? {} : { rows: [where] }
  },
)
