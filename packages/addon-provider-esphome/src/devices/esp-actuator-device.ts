import type { DeviceContext, DeviceFeature } from '@dominevo/types'
import type { EspState } from '../esphome-link.js'
import { actuatorFeatures, EspActuatorBehavior } from './esp-actuator-behavior.js'
import type { EspChildConfig } from './esp-child-config.js'
import { EspChildDevice } from './esp-child-device.js'

/** An ESPHome child that writes; what it does is {@link EspActuatorBehavior}. */
export class EspActuatorDevice extends EspChildDevice {
  private readonly actuator: EspActuatorBehavior

  constructor(ctx: DeviceContext) {
    super(ctx)
    this.actuator = new EspActuatorBehavior(this, ctx, this.feed, this.child)
    this.actuator.registerCaps()
    this.attach()
  }

  protected override declaredFeatures(child: EspChildConfig): readonly DeviceFeature[] {
    return actuatorFeatures(child)
  }

  protected ownedEntityIds(): readonly string[] {
    return this.actuator.ownedEntityIds()
  }

  protected applyState(state: EspState): void {
    this.actuator.applyState(state)
  }
}
