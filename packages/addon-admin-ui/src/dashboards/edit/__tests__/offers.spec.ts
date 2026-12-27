import { DeviceType } from '@dominevo/types'
import { CoreWidgetIdSchema } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import { CORE_OFFERS, coreOfferOf, needsDevice, offersFor, sizeOf, widgetIdOf } from '../offers'

it('offers every core widget, and to who is not an admin only what the hub gives them', () => {
  const ids = CORE_OFFERS.map(({ id }) => id)
  expect([...new Set(CORE_OFFERS.map(widgetIdOf))].sort()).toEqual(
    [...CoreWidgetIdSchema.options].sort(),
  )
  const forAll = offersFor(false).map(({ id }) => id)
  expect(ids.filter((id) => !forAll.includes(id))).toEqual([
    'sensor-chart',
    'large-reading',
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

it('offers a large control only of the devices that have one, as a tile that starts large', () => {
  const large = coreOfferOf('large-control')
  if (!large) throw new Error('no large control')
  expect(widgetIdOf(large)).toBe('device-tile')
  expect(large.deviceTypes).toContain(DeviceType.Light)
  expect(large.deviceTypes).not.toContain(DeviceType.Sensor)
  expect(large.deviceTypes).not.toContain(DeviceType.Camera)
  expect(sizeOf(large, DeviceType.Light)).toEqual({ w: 2, h: 3 })
  expect(sizeOf(large, DeviceType.AlarmPanel)).toEqual({ w: 4, h: 2 })
  expect(sizeOf(large, DeviceType.Lock)).toEqual({ w: 2, h: 2 })
})

it('offers the chart a second time, at the size of a large reading', () => {
  const large = coreOfferOf('large-reading')
  if (!large) throw new Error('no large reading')
  expect(widgetIdOf(large)).toBe('sensor-chart')
  expect(sizeOf(large, DeviceType.Sensor)).toEqual({ w: 4, h: 2 })
  expect(needsDevice(large)).toBe(true)
})
