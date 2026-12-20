import { z } from 'zod'
import {
  BaseDevice,
  type ConfigUISchemaWithValues,
  type DeviceContext,
  type DeviceFeature,
} from '@dominevo/types'
import {
  MatterEndpointBehavior,
  type MatterEndpointDerivedFacts,
} from './matter-endpoint-behavior.js'

export type { MatterEndpointDerivedFacts } from './matter-endpoint-behavior.js'

/**
 * Persisted config every Matter endpoint child carries. `nodeId`/`endpointId`
 * resolve the live endpoint; `brokerId` selects the fabric; `clusterIds` are the
 * endpoint's server clusters; `capabilities` is the derived cap list (the SAME
 * list the container computed, persisted so a restore needs no live controller).
 */
export const matterEndpointSchema = z.object({
  brokerId: z.string().min(1).describe('Registry broker id'),
  nodeId: z.string().min(1).describe('Matter operational node id'),
  endpointId: z.number().int().nonnegative().describe('Endpoint index within the node'),
  clusterIds: z.array(z.number().int().nonnegative()).default([]),
  deviceTypeIds: z.array(z.number().int().nonnegative()).default([]),
  attributes: z.array(z.string()).default([]),
  /** DoorLock FeatureMap carries Unbolting; absent = unknown (no Open). */
  lockUnbolting: z.boolean().optional(),
  /** A folded PowerSource-only endpoint whose reports feed this child's battery. */
  powerSourceEndpointId: z.number().int().nonnegative().optional(),
  capabilities: z.array(z.string()).default([]),
  system: z.literal('matter').optional(),
  integrationId: z.string().optional(),
})

export type MatterEndpointConfig = z.infer<typeof matterEndpointSchema>

/**
 * One Matter endpoint as a Dominevo accessory child. The behaviour (caps, report
 * decode, events, presence) lives in {@link MatterEndpointBehavior}, which a
 * folded node device mounts too (planning#1204).
 */
export class MatterEndpointDevice extends BaseDevice<typeof matterEndpointSchema> {
  private readonly behavior: MatterEndpointBehavior

  constructor(ctx: DeviceContext, derived?: MatterEndpointDerivedFacts) {
    const persisted = matterEndpointSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, matterEndpointSchema, { type: ctx.deviceMeta.type })
    this.behavior = new MatterEndpointBehavior(this, ctx, {
      persisted,
      derived,
    })
    void this.updateSourceInfo({
      id: `${persisted.nodeId}:${persisted.endpointId}`,
      system: 'matter',
    })
  }

  override get features(): readonly DeviceFeature[] {
    return this.behavior.features
  }

  override getSettingsUISchema(): ConfigUISchemaWithValues {
    return this.behavior.settingsSchema() ?? super.getSettingsUISchema()
  }

  override async applySettingsPatch(patch: Record<string, unknown>): Promise<void> {
    const rest = await this.behavior.applySettingsPatch(patch)
    if (Object.keys(rest).length > 0) await super.applySettingsPatch(rest)
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.behavior.activate()
  }

  override async removeDevice(): Promise<void> {
    this.behavior.deactivate()
    await super.removeDevice()
  }
}
