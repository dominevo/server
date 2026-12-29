import { z } from 'zod'
import type { DeviceContext, DeviceFeature } from '@dominevo/types'
import type { HmChannel, HmValue } from 'nodehomematic'
import { HmChildDevice, hmChildSchema } from './hm-child-device.js'
import {
  HmActuatorBehavior,
  actuatorFeatures,
  hmActuatorKindSchema,
} from './hm-actuator-behavior.js'

/** Actuator child config: the owning channel + the custom-entity kind. */
export const hmActuatorSchema = hmChildSchema.extend({
  channel: z.string().min(1).describe('Custom-entity channel address'),
  kind: hmActuatorKindSchema,
  /** Carries `battery` when the device is battery operated (the control cap is `kind`). */
  capabilities: z.array(z.string()).optional(),
})

export type HmActuatorConfig = z.infer<typeof hmActuatorSchema>

/**
 * One Homematic actuator accessory child — switch / cover / light / lock /
 * climate. Its behaviour (caps, command routing to the owned channel, status
 * decode, the maintenance battery) is {@link HmActuatorBehavior}, the same one a
 * container folded into its only actuator mounts (planning#1445).
 */
export class HmActuatorDevice extends HmChildDevice<typeof hmActuatorSchema> {
  override readonly features: readonly DeviceFeature[] = actuatorFeatures(this.config.values.kind)

  private readonly behavior: HmActuatorBehavior

  constructor(ctx: DeviceContext) {
    super(ctx, hmActuatorSchema)
    const { kind, channel, capabilities } = this.config.values
    this.behavior = new HmActuatorBehavior(this, this.feed, {
      address: this.address,
      channel,
      kind,
      capabilities: capabilities ?? [],
    })
    this.behavior.start()
    this.watchBatteryConfig()
  }

  protected override readsForeignDatapoint(channel: HmChannel, parameter: string): boolean {
    return this.behavior.readsForeignDatapoint(channel, parameter)
  }

  protected override tellsState(parameter: string, value: HmValue): boolean | null {
    return this.behavior.tellsState(parameter, value)
  }
}
