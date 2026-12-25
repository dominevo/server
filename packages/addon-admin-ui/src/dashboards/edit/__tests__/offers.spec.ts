import { DeviceType } from '@dominevo/types'
import { CoreWidgetIdSchema } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import { CORE_OFFERS, coreOfferOf, offersFor, sizeOf } from '../offers'

it('offers every core widget, and to who is not an admin only what the hub gives them', () => {
  const ids = CORE_OFFERS.map(({ id }) => id)
  expect([...ids].sort()).toEqual([...CoreWidgetIdSchema.options].sort())
  const forAll = offersFor(false).map(({ id }) => id)
  expect(ids.filter((id) => !forAll.includes(id))).toEqual(['sensor-chart', 'device-card'])
})

it('gives the card of an energy system the room it needs', () => {
  const card = coreOfferOf('device-card')
  if (!card) throw new Error('no card')
  expect(sizeOf(card, DeviceType.EnergySystem)).toEqual({ w: 6, h: 7 })
  expect(sizeOf(card, DeviceType.Weather)).toEqual({ w: 4, h: 4 })
  expect(sizeOf(card)).toEqual({ w: 4, h: 4 })
})
