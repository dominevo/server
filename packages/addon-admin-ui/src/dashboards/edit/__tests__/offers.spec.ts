import { DeviceType } from '@dominevo/types'
import { CoreWidgetIdSchema } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import {
  CORE_OFFERS,
  coreOfferOf,
  needsDevice,
  needsStyle,
  offersFor,
  sizeOf,
  widgetIdOf,
} from '../offers'

it('offers every core widget, and to who is not an admin only what the hub gives them', () => {
  const ids = CORE_OFFERS.map(({ id }) => id)
  expect([...new Set(CORE_OFFERS.map(widgetIdOf))].sort()).toEqual(
    [...CoreWidgetIdSchema.options].sort(),
  )
  const forAll = offersFor(false).map(({ id }) => id)
  expect(ids.filter((id) => !forAll.includes(id))).toEqual([
    'sensor-chart',
    'large-reading',
    // Offered to nobody: it is added as a device.
    'scene-button',
    'device-card',
    'auto-list',
    'computed-value',
  ])
})

it('gives the card of a device the room its content needs', () => {
  const card = coreOfferOf('device-card')
  if (!card) throw new Error('no card')
  expect(sizeOf(card, DeviceType.EnergySystem)).toEqual({ w: 6, h: 11 })
  expect(sizeOf(card, DeviceType.Light)).toEqual({ w: 4, h: 5 })
  expect(sizeOf(card, DeviceType.Weather)).toEqual({ w: 4, h: 4 })
  expect(sizeOf(card)).toEqual({ w: 4, h: 4 })
})

it('asks how a device looks, and no more offers the ways one can look as widgets', () => {
  const offered = offersFor(true)
  expect(offered.filter(needsStyle).map(({ id }) => id)).toEqual(['device-tile'])
  expect(offered.map(({ id }) => id)).not.toContain('scene-button')
  // The styles that are not drawn yet are still reached as before.
  expect(offered.map(({ id }) => id)).toEqual(
    expect.arrayContaining(['sensor-chart', 'large-reading', 'battery', 'camera', 'media-player']),
  )
  // One that is on a page already keeps its settings.
  expect(coreOfferOf('scene-button')).toBeDefined()
})

it('offers the chart a second time, at the size of a large reading', () => {
  const large = coreOfferOf('large-reading')
  if (!large) throw new Error('no large reading')
  expect(widgetIdOf(large)).toBe('sensor-chart')
  expect(sizeOf(large, DeviceType.Sensor)).toEqual({ w: 4, h: 2 })
  expect(needsDevice(large)).toBe(true)
})
