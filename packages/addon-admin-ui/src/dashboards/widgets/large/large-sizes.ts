/**
 * The size a large control starts at. Like the card (`card-sizes.ts`), it is known only by the type
 * of the device, before anything of it is read. The types here are also the ones the catalogue asks
 * a device among: every other one has no large control.
 */
import { DeviceType } from '@dominevo/types'
import type { GridSize } from '../../model/layout'

const TALL: GridSize = { w: 2, h: 3 }
const SQUARE: GridSize = { w: 2, h: 2 }

const START_SIZES: Readonly<Partial<Record<DeviceType, GridSize>>> = {
  [DeviceType.Light]: TALL,
  [DeviceType.Cover]: TALL,
  [DeviceType.Fan]: TALL,
  [DeviceType.Climate]: TALL,
  [DeviceType.WaterHeater]: TALL,
  [DeviceType.MediaPlayer]: { w: 4, h: 3 },
  [DeviceType.AlarmPanel]: { w: 4, h: 2 },
  [DeviceType.Lock]: SQUARE,
  [DeviceType.Vacuum]: SQUARE,
  [DeviceType.LawnMower]: SQUARE,
  [DeviceType.Switch]: SQUARE,
  [DeviceType.Valve]: SQUARE,
}

export const LARGE_TYPES: readonly string[] = Object.keys(START_SIZES)

const SIZES: ReadonlyMap<string, GridSize> = new Map(Object.entries(START_SIZES))

/** Of a device whose type is not known yet, the size most of them start at. */
export const largeSizeOf = (deviceType: string | undefined): GridSize =>
  (deviceType === undefined ? undefined : SIZES.get(deviceType)) ?? TALL
