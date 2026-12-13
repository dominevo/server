/**
 * A standalone multi-lens camera, as a container with one camera per lens.
 *
 * The container is the box: it holds the address and the login once and publishes them to the
 * lens group (`lens-group.ts`). The wide lens camera logs in with that connection and owns the
 * session; the tele lens camera borrows it. A function nobody lists for a lens is not registered
 * there (`lensOwns`), so there is one siren, one intercom, one set of presets: no duplicates.
 */

import {
  type AccessoryChildSpec,
  BaseDevice,
  type DeviceContext,
  type DeviceFeature,
  DeviceType,
} from '@dominevo/types'
import { z } from 'zod'
import { type LensConnection, reolinkLensGroups } from './lens-group.js'
import type { LensKey, LensPlan } from './multifocal-topology.js'
import { ReolinkCamera } from './reolink-camera.js'
import { type ReolinkCameraConfig, ReolinkLensConfigSchema, reolinkCameraSchema } from './schema.js'

export type ReolinkLensConfig = z.infer<typeof ReolinkLensConfigSchema>
export type LensFunction = keyof ReolinkLensConfig['functions']

/** What the container persists: the connection of the box and the lens plan. */
export const reolinkLensContainerSchema = reolinkCameraSchema
  .pick({
    host: true,
    port: true,
    username: true,
    password: true,
    transport: true,
    uid: true,
    udpDiscoveryMethod: true,
    deviceCache: true,
  })
  .extend({
    lenses: z.array(ReolinkLensConfigSchema).min(2),
    /** Set when the camera sits behind a hub: both lenses are hub children of this channel. */
    integrationId: z.string().min(1).optional(),
    channel: z.number().int().nonnegative().optional(),
  })
export type ReolinkLensContainerConfig = z.infer<typeof reolinkLensContainerSchema>

/** The container stands for its wide lens, and for the tele one only when there is no wide. */
export const LENS_CONTAINER_PRIMARY_PREFERENCE: readonly LensKey[] = ['wide', 'tele']

const LENS_LABEL: Readonly<Record<LensKey, string>> = {
  wide: 'Wide',
  tele: 'Tele',
}

export function lensConfigOf(lens: LensPlan): ReolinkLensConfig {
  return {
    key: lens.key,
    channel: lens.channel,
    variant:
      lens.variant === 'telephoto'
        ? 'telephoto'
        : lens.variant === 'autotrack'
          ? 'autotrack'
          : 'default',
    functions: {
      motion: lens.motion,
      intercom: lens.intercom,
      presets: lens.presets,
      zoom: lens.zoom,
      ptz: lens.ptz,
    },
  }
}

/** Does this camera own `fn`? A camera with no lens (the common case) owns everything. */
export function lensOwns(lens: ReolinkLensConfig | undefined, fn: LensFunction): boolean {
  return lens === undefined || lens.functions[fn]
}

export interface LensChildConfig {
  readonly suffix: LensKey
  readonly label: string
  readonly config: Partial<ReolinkCameraConfig> & {
    readonly lens: ReolinkLensConfig
    readonly lensGroup: string
  }
}

/**
 * One camera config per lens, in lens order (wide first). The suffix is the lens key, so the
 * stable id of a lens never changes: a re-sync finds the same row and keeps it.
 *
 * Standalone: each lens carries the connection so it restores on its own. Behind a hub: each
 * lens is a hub child of the channel (integration + channel + uid), with no address or password.
 */
export function lensChildConfigs(
  container: ReolinkLensContainerConfig,
  groupId: string,
): readonly LensChildConfig[] {
  const { integrationId, channel } = container
  const behindHub = integrationId !== undefined && channel !== undefined
  return container.lenses.map((lens) => ({
    suffix: lens.key,
    label: LENS_LABEL[lens.key],
    config: {
      host: container.host,
      port: container.port,
      username: container.username,
      transport: container.transport,
      ...(behindHub ? {} : { password: container.password }),
      ...(container.uid !== undefined ? { uid: container.uid } : {}),
      ...(container.udpDiscoveryMethod !== undefined
        ? { udpDiscoveryMethod: container.udpDiscoveryMethod }
        : {}),
      ...(container.deviceCache !== undefined ? { deviceCache: container.deviceCache } : {}),
      ...(behindHub ? { integrationId, channel } : {}),
      lens,
      lensGroup: groupId,
    },
  }))
}

export class ReolinkLensContainer extends BaseDevice<typeof reolinkLensContainerSchema> {
  readonly features: readonly DeviceFeature[] = []

  private readonly readConnection = (): LensConnection => ({
    host: this.config.get('host'),
    port: this.config.get('port'),
    username: this.config.get('username'),
    password: this.config.get('password'),
    transport: this.config.get('transport'),
    uid: this.config.get('uid'),
    udpDiscoveryMethod: this.config.get('udpDiscoveryMethod'),
  })

  constructor(ctx: DeviceContext) {
    super(ctx, reolinkLensContainerSchema, { type: DeviceType.Container })
    // Behind a hub the session is the hub's; the container publishes a connection only when it owns one.
    if (this.config.get('integrationId') === undefined) {
      reolinkLensGroups.publishConnection(this.stableId, this.readConnection)
    }
  }

  /** One camera per lens; the same rows on every boot. */
  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    const stored = reolinkLensContainerSchema.safeParse(this.config.values)
    if (!stored.success) {
      this.ctx.logger.warn('lens container config unreadable — no lens cameras this boot', {
        tags: { deviceId: this.id },
        meta: { error: stored.error.message },
      })
      return []
    }
    return lensChildConfigs(stored.data, this.stableId).map((child) => ({
      stableIdSuffix: child.suffix,
      meta: { type: DeviceType.Camera, name: `${this.name} ${child.label}` },
      config: child.config,
      factory: (ctx) => new ReolinkCamera(ctx),
    }))
  }

  override async removeDevice(): Promise<void> {
    reolinkLensGroups.dropConnection(this.stableId, this.readConnection)
    await super.removeDevice()
  }
}
