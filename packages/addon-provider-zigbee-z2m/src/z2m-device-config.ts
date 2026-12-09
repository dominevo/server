/**
 * Persisted config of the devices of an integration. Per-device configuration lives ONLY in
 * `ctx.settings.*DeviceStore` (D865); what is here is identity and the plan the device registered
 * its caps from, which a restart restores before the server has said anything.
 */
import { z } from 'zod'
import { Z2mPlanSchema } from './z2m-exposes.js'

export const Z2M_SYSTEM = 'provider-zigbee-z2m'
export const Z2M_GATEWAY_ID = 'gateway'

export const zigbeeGatewaySchema = z.object({
  equipment: z.literal(Z2M_GATEWAY_ID),
  integrationId: z.string().min(1).describe('Owning integration'),
  system: z.literal(Z2M_SYSTEM).optional(),
})

export const zigbeeDeviceSchema = z.object({
  /** `ieee_address`: the one thing Zigbee2MQTT never changes about a device. */
  equipment: z.string().min(1).describe('IEEE address of the device'),
  integrationId: z.string().min(1).describe('Owning integration'),
  system: z.literal(Z2M_SYSTEM).optional(),
  plan: Z2mPlanSchema.nullish(),
  /** The last `friendly_name` this device saw: the base a remote rename is detected against. */
  friendlyName: z.string().min(1).optional(),
  /**
   * The server offers firmware updates for this device: its Update child is declared from this
   * flag until the server lists the device again, so a boot before the first listing never reads
   * as "no firmware child any more".
   */
  firmware: z.boolean().optional(),
})
export type ZigbeeDeviceConfig = z.infer<typeof zigbeeDeviceSchema>

/** The suffix of the equipment id of a device's firmware Update child: `<ieee>#update`. */
export const Z2M_UPDATE_SUFFIX = '#update'

export function updateEquipmentOf(ieee: string): string {
  return ieee + Z2M_UPDATE_SUFFIX
}

/** The IEEE address an Update device's equipment id names; null when it is not one. */
export function ieeeOfUpdateEquipment(equipment: string): string | null {
  return equipment.endsWith(Z2M_UPDATE_SUFFIX) && equipment.length > Z2M_UPDATE_SUFFIX.length
    ? equipment.slice(0, -Z2M_UPDATE_SUFFIX.length)
    : null
}

export const zigbeeUpdateSchema = z.object({
  equipment: z.string().min(1).describe('IEEE address of the device, then #update'),
  integrationId: z.string().min(1).describe('Owning integration'),
  system: z.literal(Z2M_SYSTEM).optional(),
})

/** The infix of the equipment id of a device's select child: `<ieee>#select:<property>`. */
export const Z2M_SELECT_INFIX = '#select:'

export function selectEquipmentOf(ieee: string, property: string): string {
  return ieee + Z2M_SELECT_INFIX + property
}

export const zigbeeSelectSchema = z.object({
  /** `<ieee>#select:<property>`: never the parent's bare ieee, which the adoption list keys on. */
  equipment: z
    .string()
    .min(1)
    .describe('IEEE address of the device, then #select: and the property'),
  integrationId: z.string().min(1).describe('Owning integration'),
  system: z.literal(Z2M_SYSTEM).optional(),
  ieee: z.string().min(1).describe('IEEE address of the device the select belongs to'),
  property: z.string().min(1).describe('State property the select reads and writes'),
  /** The values the expose listed when the child was spawned; the live listing replaces them. */
  options: z.array(z.string()).default([]),
})
export type ZigbeeSelectConfig = z.infer<typeof zigbeeSelectSchema>
