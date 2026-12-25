/**
 * The size the large card of a device starts at. It is known only by the type of the device, before
 * anything of it is read, so it has the room of what such a device usually shows; what shows more
 * scrolls. Measured in the browser: a card is as tall on a phone as on a computer.
 */
import { DeviceType } from '@dominevo/types'
import type { GridSize } from '../model/layout'

const rows = (h: number): GridSize => ({ w: 4, h })

const CARD_SIZES: Readonly<Partial<Record<DeviceType, GridSize>>> = {
  [DeviceType.Automation]: rows(3),
  [DeviceType.Button]: rows(3),
  [DeviceType.Image]: rows(3),
  [DeviceType.Notifier]: rows(3),
  [DeviceType.Script]: rows(3),
  [DeviceType.Climate]: rows(5),
  [DeviceType.Cover]: rows(5),
  [DeviceType.EventEmitter]: rows(5),
  [DeviceType.Fan]: rows(5),
  [DeviceType.Light]: rows(5),
  [DeviceType.PetFountain]: rows(5),
  [DeviceType.Siren]: rows(5),
  [DeviceType.Switch]: rows(5),
  [DeviceType.WaterHeater]: rows(5),
  [DeviceType.Dishwasher]: rows(6),
  [DeviceType.Dryer]: rows(6),
  [DeviceType.HeatPump]: rows(6),
  [DeviceType.MediaPlayer]: rows(6),
  [DeviceType.Washer]: rows(6),
  [DeviceType.WeatherStation]: rows(7),
  // The flows of a whole house, its totals and the charts of the day.
  [DeviceType.EnergySystem]: { w: 6, h: 11 },
}

const SIZES: ReadonlyMap<string, GridSize> = new Map(Object.entries(CARD_SIZES))

/** `undefined` where the card fits the size every other one starts at. */
export const cardSizeOf = (deviceType: string | undefined): GridSize | undefined =>
  deviceType === undefined ? undefined : SIZES.get(deviceType)
