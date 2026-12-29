import { CoreWidgetIdSchema } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import { CORE_OFFERS, coreOfferOf, needsDevice, needsStyle, offersFor, sizeOf } from '../offers'

it('offers every core widget, and to who is not an admin only what the hub gives them', () => {
  const ids = CORE_OFFERS.map(({ id }) => id)
  expect([...ids].sort()).toEqual([...CoreWidgetIdSchema.options].sort())
  const forAll = offersFor(false).map(({ id }) => id)
  expect(ids.filter((id) => !forAll.includes(id))).toEqual([
    // Offered to nobody: they are added as a device.
    'sensor-chart',
    'battery',
    'scene-button',
    'media-player',
    'device-card',
    'auto-list',
    'computed-value',
  ])
})

it.each([
  true,
  false,
])('has one entry for a device, which asks how it looks (admin: %s)', (isAdmin) => {
  const offered = offersFor(isAdmin)
  expect(offered.filter(needsStyle).map(({ id }) => id)).toEqual(['device-tile'])
  expect(offered.filter(needsDevice).map(({ id }) => id)).toEqual([
    'device-tile',
    'camera',
    'energy',
    'camera-events',
  ])
})

it.each([
  'sensor-chart',
  'battery',
  'scene-button',
  'media-player',
  'device-card',
])('still knows %s, for the settings of the ones on pages already', (id) => {
  const offer = coreOfferOf(id)
  expect(offer).toMatchObject({ id, placedOnly: true })
  expect(offer && sizeOf(offer)).toBeDefined()
})
