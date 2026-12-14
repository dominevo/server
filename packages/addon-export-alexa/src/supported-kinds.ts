import { DeviceType } from '@dominevo/types'

/** UI filter for the Export picker. `alarm-panel` publishes an
 *  `Alexa.SecurityPanelController` endpoint (`endpoints/builder.ts`). */
export const SUPPORTED_KINDS: readonly string[] = [
  'camera',
  'doorbell',
  DeviceType.AlarmPanel,
  // R5 (D775): non-camera devices with an Alexa interface — see
  // `endpoints/generic-device.ts` for which caps map and which do not.
  DeviceType.Light,
  DeviceType.Switch,
  DeviceType.Siren,
  DeviceType.Sensor,
  DeviceType.Lock,
  DeviceType.Presence,
  // D874 / D1033: every thermostat and air conditioner is a `climate` device.
  DeviceType.Climate,
  // D869: blinds, shutters, awnings, curtains (a garage door or gate is selectable
  // but withheld until the confirmation-gated phase).
  DeviceType.Cover,
  // D869: a fan (power, speed, oscillation, presets) and a media player (a TV: power,
  // volume, channel, playback, input) each have an adapter in `endpoints/adapters`.
  DeviceType.Fan,
  DeviceType.MediaPlayer,
  DeviceType.Generic,
]
