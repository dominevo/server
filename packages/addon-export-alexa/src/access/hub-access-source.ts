/**
 * The production wiring of the S1 gate: user grants from the hub's user store,
 * device metadata from the device registry — the two authorities that own them.
 * Kept out of the addon class so the class stays a composition root.
 */
import type { AddonContext } from '@dominevo/types'
import { AlexaAccessGate } from './access-gate.js'

export function createHubAccessGate(ctx: AddonContext): AlexaAccessGate {
  return new AlexaAccessGate({
    logger: ctx.logger,
    listUserGrants: async () => {
      const users = await ctx.api.userManagement.listUsers.query()
      // A disabled user derives no access: it is left out, so the gate sees nobody.
      return users
        .filter((u) => !u.disabled)
        .map((u) => ({ userId: u.id, isAdmin: u.isAdmin, scopes: u.scopes }))
    },
    getAreas: async () => ctx.api.deviceManager.listAreas.query(),
    getDeviceMeta: async (deviceId) => {
      const device = await ctx.api.deviceManager.getDevice.query({ deviceId })
      if (device === null) return null
      return {
        id: device.id,
        type: String(device.type),
        location: device.location,
        areaId: device.areaId ?? null,
        parentDeviceId: device.parentDeviceId,
      }
    },
  })
}
