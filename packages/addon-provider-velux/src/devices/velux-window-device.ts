import {
  type AccessoryChildSpec,
  BaseDevice,
  type ContainerFoldDeclaration,
  type DeviceContext,
  DeviceRole,
  DeviceType,
  type IDevice,
} from '@dominevo/types'
import type { VeluxWindowConfig } from '../config.js'
import { veluxWindowSchema } from '../config.js'
import { veluxGateways } from '../velux-node-resolver.js'
import { VeluxCoverDevice } from './velux-cover-device.js'
import { VeluxRainSensorDevice } from './velux-rain-sensor-device.js'

/**
 * A VELUX roof window with an integrated rain sensor: one
 * {@link DeviceType.Container} that groups the window's cover and its rain
 * sensor, both following the same gateway node. A single-function product
 * (shutter, blind, awning, window without rain) is a plain cover instead.
 */
export class VeluxWindowDevice extends BaseDevice<typeof veluxWindowSchema> {
  readonly features = [] as const

  constructor(ctx: DeviceContext) {
    const cfg = veluxWindowSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, veluxWindowSchema, { type: DeviceType.Container })
    this.online = veluxGateways.getManager(cfg.integrationId)?.status === 'connected'
    void this.updateSourceInfo({ id: cfg.nativeId, system: 'velux' })
  }

  /**
   * The fold this window declares (planning#1458): it IS a cover with a rain sensor, and the rain
   * sensor is no actuator, so the cover is the only primary child. Decided from the stored
   * product kind alone (a window container exists only for a product the gateway reported with a
   * rain sensor when it was adopted), never from a live gateway answer. Frozen once applied.
   */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const stored = this.ctx.deviceMeta.fold
    if (stored?.appliedAt !== undefined) {
      return { type: stored.type, primaryChildKey: stored.primaryChildKey }
    }
    return VELUX_WINDOW_FOLD
  }

  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    return veluxWindowChildrenOf({ config: this.config.values, name: this.name, deviceId: this.id })
  }
}

/** The fold every Velux window container declares: it becomes its cover. */
export const VELUX_WINDOW_FOLD: ContainerFoldDeclaration = {
  type: DeviceType.Cover,
  primaryChildKey: 'cover',
}

/** What the accessory specs of a window are built from. */
export interface VeluxWindowSource {
  readonly config: Pick<VeluxWindowConfig, 'nodeId' | 'serial' | 'integrationId' | 'coverClass'>
  readonly name: string
  readonly deviceId: number
}

/** The cover and the rain sensor of one window; a folded device keeps the rain sensor only. */
export function veluxWindowChildrenOf(source: VeluxWindowSource): readonly AccessoryChildSpec[] {
  const { config: cfg, name, deviceId } = source
  const node = {
    nodeId: cfg.nodeId,
    serial: cfg.serial,
    integrationId: cfg.integrationId,
    system: 'velux' as const,
  }
  const link = { linkDeviceId: deviceId, integrationId: cfg.integrationId }
  return [
    {
      stableIdSuffix: 'cover',
      meta: { type: DeviceType.Cover, name, ...link },
      config: { ...node, coverClass: cfg.coverClass },
      factory: (childCtx: DeviceContext): IDevice => new VeluxCoverDevice(childCtx),
    },
    {
      stableIdSuffix: 'rain',
      // The role is stamped from THIS spec on the first spawn only (like the name); the
      // child constructor's `role` option only sets the in-memory field.
      meta: {
        type: DeviceType.Sensor,
        role: DeviceRole.LeakSensor,
        name: `${name} rain`,
        ...link,
      },
      config: node,
      factory: (childCtx: DeviceContext): IDevice => new VeluxRainSensorDevice(childCtx),
    },
  ] satisfies readonly AccessoryChildSpec[]
}
