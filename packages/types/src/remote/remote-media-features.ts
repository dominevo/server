/**
 * Which media-player surfaces a remote's BOUND roles give a device (D967
 * amendment). A television driven by infrared reports nothing, so its surface is
 * exactly what the operator wired: a bound `volume_up` is `VolumeStep`, never a
 * level. One mapping, read by the composer (the device's `features`) and by an
 * exporter deciding what to offer.
 */
import { DeviceFeature } from '../device/device-type.js'
import { isRemoteWidgetRole } from './remote-roles.js'

const FEATURE_ROLES: readonly (readonly [DeviceFeature, readonly string[]])[] = [
  [DeviceFeature.MediaPlayerPower, ['power', 'power_on', 'power_off']],
  [DeviceFeature.MediaPlayerVolumeStep, ['volume_up', 'volume_down']],
  [DeviceFeature.MediaPlayerChannelStep, ['channel_up', 'channel_down']],
  [DeviceFeature.MediaPlayerMute, ['mute']],
  [DeviceFeature.MediaPlayerStop, ['stop']],
  [DeviceFeature.MediaPlayerNext, ['next']],
  [DeviceFeature.MediaPlayerPrevious, ['previous']],
]

const DEDICATED_ROLES: ReadonlySet<string> = new Set(FEATURE_ROLES.flatMap(([, roles]) => roles))

/**
 * The features the bound roles stand for, in a stable order. A source surface
 * exists only for DECLARED sources (planning#460): a bound `input` or custom
 * button is a button, not a source.
 */
export function mediaPlayerFeaturesOfRoles(
  roles: readonly string[],
  declaredSources: number,
): readonly DeviceFeature[] {
  const bound = new Set(roles)
  const fixed = FEATURE_ROLES.filter(([, wanted]) => wanted.some((role) => bound.has(role))).map(
    ([feature]) => feature,
  )
  // A button without a dedicated media-player method is a key (a role, or the
  // operator's own `custom:<key>`); a widget is not pressed.
  const withKeys = roles.some((role) => !DEDICATED_ROLES.has(role) && !isRemoteWidgetRole(role))
    ? [...fixed, DeviceFeature.MediaPlayerKeys]
    : fixed
  return declaredSources > 0 ? [...withKeys, DeviceFeature.MediaPlayerSelectSource] : withKeys
}
