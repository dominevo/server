import { type PersonalDeviceErrorCode, userError } from '@dominevo/types'

/** Typed refusals of the app-facing cap; the code reaches the app as `personal-device.<code>`. */
export function personalDeviceError(code: PersonalDeviceErrorCode, deviceId?: number): Error {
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
  }
}
