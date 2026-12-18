import {
  DeviceRole,
  DeviceType,
  type AccessoryChildSpec,
  type DeviceContext,
  type IDevice,
} from '@dominevo/types'
import type { PersonalReadingKind } from '../config.js'
import { PersonalReadingDevice } from './personal-reading-device.js'

interface ReadingShape {
  readonly role: DeviceRole
  readonly label: string
}

const READING_SHAPES: Readonly<Record<PersonalReadingKind, ReadingShape>> = {
  appState: { role: DeviceRole.EnumSensor, label: 'app state' },
  steps: { role: DeviceRole.NumericSensor, label: 'steps' },
  freeStorage: { role: DeviceRole.NumericSensor, label: 'free storage' },
  pressure: { role: DeviceRole.PressureSensor, label: 'pressure' },
  ambientLight: { role: DeviceRole.AmbientLightSensor, label: 'ambient light' },
}

export interface PersonalReadingParent {
  readonly name: string
  readonly deviceId: number
}

/** The accessory child of each reading seen so far, in the order the readings first arrived. */
export function personalReadingChildren(
  parent: PersonalReadingParent,
  seen: readonly PersonalReadingKind[],
): readonly AccessoryChildSpec[] {
  return seen.map((reading): AccessoryChildSpec => {
    const shape = READING_SHAPES[reading]
    return {
      stableIdSuffix: reading,
      meta: {
        type: DeviceType.Sensor,
        role: shape.role,
        name: `${parent.name} ${shape.label}`,
        linkDeviceId: parent.deviceId,
      },
      config: { reading },
      factory: (ctx: DeviceContext): IDevice => new PersonalReadingDevice(ctx),
    }
  })
}
