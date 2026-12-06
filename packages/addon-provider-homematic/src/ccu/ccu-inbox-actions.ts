import type { z } from 'zod'
import type { CcuActionDeps } from './ccu-facade.js'
import { requireConfirmed, requireFacade } from './ccu-facade.js'
import type { ConfirmInboxInputSchema, ConfirmInboxResult } from './ccu-schemas.js'

type ConfirmInboxInput = z.infer<typeof ConfirmInboxInputSchema>

/** Taking a freshly paired device out of the CCU inbox, as "Done" does in the CCU web interface. */
export function buildCcuInboxHandlers(deps: CcuActionDeps) {
  return {
    confirmCcuInboxDevice: async (input: ConfirmInboxInput): Promise<ConfirmInboxResult> => {
      requireConfirmed(input.confirmed)
      const facade = requireFacade(deps, input.integrationId)
      const confirmed = await facade.confirmInboxDevice(input.address)
      if (!confirmed.readyConfig) {
        throw new Error(`The CCU still lists ${input.address} in its inbox after the confirmation`)
      }
      const deviceId = (await deps.adoptedAddresses(input.integrationId)).get(input.address)
      deps.logger.info('Homematic: device taken out of the CCU inbox', {
        ...(deviceId === undefined ? {} : { tags: { deviceId } }),
        meta: { integrationId: input.integrationId, address: input.address },
      })
      deps.ccuChanged(input.integrationId)
      return { address: confirmed.address, inbox: false }
    },
  }
}
