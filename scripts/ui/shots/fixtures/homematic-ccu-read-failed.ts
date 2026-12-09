import { defineFixtures } from './_define'
import { ACTIONS } from './homematic-ccu'

/**
 * The CCU page when the device read failed: list it BEFORE `homematic-ccu`
 * (`--fixtures homematic-ccu-read-failed,homematic-ccu`); every other action answers as there.
 */
export default defineFixtures({
  area: 'homematic-ccu-read-failed',
  description: 'Homematic CCU page whose device list could not be read (devicesRead: failed)',
  handlers: {
    'mut:addons.custom': (input: unknown) => {
      const action =
        input !== null && typeof input === 'object' && 'action' in input ? input.action : undefined
      if (action === 'listCcuDevices') {
        return {
          devices: [],
          devicesRead: 'failed',
          devicesError: 'XML-RPC call timed out after 10 s',
        }
      }
      if (typeof action === 'string' && action in ACTIONS) return ACTIONS[action]
      return { ok: true }
    },
  },
})
