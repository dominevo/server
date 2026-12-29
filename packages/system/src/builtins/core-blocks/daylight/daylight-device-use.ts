/**
 * The day and night setting in the answer to "what uses this device" (`describeDeviceUse`). A sensor
 * source names a device by id; deleting the device leaves the setting as it is and the sun answers,
 * so the reference is `kept`. A setting that cannot be read is a failed answer, never "not used".
 */
import {
  CORE_BLOCKS_ADDON_ID,
  errMsg,
  type IDaylightPhaseProvider,
  type IDeviceRemovalHookProvider,
} from '@dominevo/types'
import { DAYLIGHT_SETTINGS_ROW_ID } from './daylight-phase-service.js'

export function withDaylightUse(
  hook: IDeviceRemovalHookProvider,
  daylight: Pick<IDaylightPhaseProvider, 'getSettings'>,
): IDeviceRemovalHookProvider {
  const describe = hook.describeDeviceUse
  if (describe === undefined) return hook
  return {
    ...hook,
    describeDeviceUse: async (input) => {
      const use = await describe(input)
      if (use.read === 'failed') return use
      try {
        const settings = await daylight.getSettings({})
        if (settings.source !== 'sensor' || settings.deviceId !== input.deviceId) return use
        return {
          ...use,
          references: [
            ...use.references,
            {
              kind: 'daylight-setting',
              owner: CORE_BLOCKS_ADDON_ID,
              refId: DAYLIGHT_SETTINGS_ROW_ID,
              label: 'Day and night',
              effect: 'kept',
            },
          ],
        }
      } catch (err: unknown) {
        return { read: 'failed', error: errMsg(err), references: [] }
      }
    },
  }
}
