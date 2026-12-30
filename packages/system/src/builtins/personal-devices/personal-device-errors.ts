import { type PersonalDeviceErrorCode, userError } from '@dominevo/types'

/** Typed refusals of the app-facing cap; the code reaches the app as `personal-device.<code>`. */
export function personalDeviceError(
  code: PersonalDeviceErrorCode,
  deviceId?: number,
  retryAfter = 0,
): Error {
  const params = deviceId === undefined ? undefined : { id: deviceId }
  switch (code) {
    case 'not-found':
      return userError('personal-device.not-found', params, 'Personal device not found')
    case 'not-owner':
      return userError('personal-device.not-owner', params, 'This device belongs to another user')
    case 'installation-mismatch':
      return userError(
        'personal-device.installation-mismatch',
        params,
        'This device is registered for another installation of the app',
      )
    case 'installation-in-use':
      return userError(
        'personal-device.installation-in-use',
        params,
        'This installation already reports as another device',
      )
    case 'push-not-registered':
      return userError(
        'personal-device.push-not-registered',
        params,
        'This device has no push registration',
      )
    case 'push-key-invalid':
      return userError(
        'personal-device.push-key-invalid',
        params,
        'The push public key is not a valid RSA key',
      )
    case 'push-relay-invalid':
      return userError(
        'personal-device.push-relay-invalid',
        params,
        'The push relay address is not acceptable',
      )
    case 'push-platform-mismatch':
      return userError(
        'personal-device.push-platform-mismatch',
        params,
        'That field does not belong to the platform this phone registered for push',
      )
    case 'rate-limited':
      return userError(
        'personal-device.rate-limited',
        { ...params, retryAfter },
        `Too many test notifications: try again in ${retryAfter} s`,
      )
    case 'group-not-found':
      return userError(
        'personal-device.group-not-found',
        params,
        'That notification group does not exist or you cannot use it',
      )
    case 'scope-not-found':
      return userError(
        'personal-device.scope-not-found',
        params,
        'That group or category is not one this phone can mute',
      )
    case 'not-a-phone':
      return userError(
        'personal-device.not-a-phone',
        params,
        'A watch is paired through one of your own phones',
      )
    case 'too-many-pairings':
      return userError(
        'personal-device.too-many-pairings',
        params,
        'Too many pending watch pairings: cancel one or wait for it to expire',
      )
    case 'pairing-not-found':
      return userError(
        'personal-device.pairing-not-found',
        params,
        'That watch pairing does not exist or has ended',
      )
    case 'not-a-session':
      return userError(
        'personal-device.not-a-session',
        params,
        'A watch is paired from a signed-in session, not from a device credential',
      )
    case 'not-this-device':
      return userError(
        'personal-device.not-this-device',
        params,
        'A device credential acts only for the device it was issued to',
      )
  }
}
