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
import { type LensConnection, type LensObserver, reolinkLensGroups } from './lens-group.js'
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
 * No lens stores a password. A standalone lens reads the connection from its container (the
 * lens group) at login, so the secret lives in ONE place, the container's own keychain-backed
 * config, and a password edit reaches both lenses. A lens still carries the non-secret host and
 * username so its row is valid before the container has published. Behind a hub each lens is a
 * hub child of the channel (integration + channel + uid), with no address login at all.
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
    reolinkLensGroups.addObserver(this.stableId, this.lensObserver)
  }

  /**
   * The box is asleep when its lenses say so. The container carries no battery slice of its own
   * (the lens cameras do), so this is the live in-process reading, never a persisted claim.
   */
  sleeping = false

  /** The container follows the speaking lens: online through the device status, sleep in memory. */
  private readonly lensObserver: LensObserver = {
    markOnline: (online) => this.markOnline(online),
    applyHubSleepState: (sleeping) => {
      this.sleeping = sleeping
    },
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
    reolinkLensGroups.removeObserver(this.stableId, this.lensObserver)
    await super.removeDevice()
  }
}

/** A device the addon owns, reduced to what removing a lens group needs. */
export interface LensDeviceRef {
  readonly id: number
  readonly stableId: string
  readonly kind: 'container' | 'camera'
  /** The container stableId a lens camera belongs to. */
  readonly lensGroup?: string | undefined
}

/**
 * What to remove when `deviceId` is released: a lens camera or a container takes its whole
 * group with it (lens cameras first, then the container), so no lens is left without its box
 * and no container without lenses. Any other device removes only itself.
 */
export function planLensGroupRemoval(
  devices: readonly LensDeviceRef[],
  deviceId: number,
): readonly number[] {
  const target = devices.find((d) => d.id === deviceId)
  if (target === undefined) return [deviceId]
  const group = target.kind === 'container' ? target.stableId : target.lensGroup
  if (group === undefined) return [deviceId]
  const lenses = devices.filter((d) => d.kind === 'camera' && d.lensGroup === group)
  const container = devices.filter((d) => d.kind === 'container' && d.stableId === group)
  return [...new Set([...lenses, ...container].map((d) => d.id).concat(deviceId))]
}

/** The lens group a device belongs to (a container IS its group); undefined for any other device. */
export function lensGroupOf(
  devices: readonly LensDeviceRef[],
  deviceId: number,
): string | undefined {
  const target = devices.find((d) => d.id === deviceId)
  if (target === undefined) return undefined
  return target.kind === 'container' ? target.stableId : target.lensGroup
}

/**
 * The container of ONE group when no lens camera of it is left: nothing to show, so it is
 * removed. Scoped to the released group — another group's container, even one still booting
 * its lenses, is never this sweep's business.
 */
export function orphanedLensContainers(
  devices: readonly LensDeviceRef[],
  group: string,
): readonly number[] {
  const hasLens = devices.some((d) => d.kind === 'camera' && d.lensGroup === group)
  if (hasLens) return []
  return devices.filter((d) => d.kind === 'container' && d.stableId === group).map((d) => d.id)
}
