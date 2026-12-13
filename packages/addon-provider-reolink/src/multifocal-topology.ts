/**
 * The lens plan of a multi-lens Reolink camera, from what the library reports.
 *
 * Pure: it reads a `DualLensChannelAnalysis` (and, when the library gave one,
 * its `lensCount`) and answers which lenses exist, where each one is reached
 * (channel + stream variant) and which lens OWNS each function. The camera
 * then becomes a container with one camera per lens (a one-channel dual-lens
 * camera, a Duo, has one stream and stays a plain camera: `null` here).
 *
 * Two layouts exist:
 *  - standalone: wide on channel 0, tele on channel 1 (`sharedChannel` false);
 *  - behind a hub: both lenses live on ONE channel, told apart by `variant`
 *    (`sharedChannel` true).
 *
 * Ownership is unique per function: motion, intercom and presets belong to
 * the lens whose channel the library lists for them (wide on a shared
 * channel, where both entries read the same flags); zoom belongs to the lens
 * that reports it (tele); pan/tilt belongs to every lens that reports it.
 */

import type { DualLensChannelAnalysis, NativeVideoStreamVariant } from '@apocaliss92/nodelink-js'
import type { IScopedLogger } from '@dominevo/types'

export type LensKey = 'wide' | 'tele'

/** Wide first: the primary child, and the lens that owns the shared functions. */
export const LENS_ORDER: readonly LensKey[] = ['wide', 'tele']

export interface LensPlan {
  readonly key: LensKey
  readonly channel: number
  /** Stream / snapshot variant that selects this lens on its channel. */
  readonly variant: NativeVideoStreamVariant
  readonly motion: boolean
  readonly intercom: boolean
  readonly presets: boolean
  readonly zoom: boolean
  /** Pan and tilt. */
  readonly ptz: boolean
}

export interface MultifocalPlan {
  readonly lenses: readonly LensPlan[]
  /** Both lenses answer on one channel (behind a hub). */
  readonly sharedChannel: boolean
  /** The lens that receives the camera's native motion / AI events. */
  readonly motionLens: LensKey
  /** The library gave no analysis (behind a hub): the documented default layout was applied. */
  readonly defaulted?: true
}

function lensKeyOf(lensType: 'wide' | 'telephoto' | undefined): LensKey | null {
  if (lensType === 'wide') return 'wide'
  if (lensType === 'telephoto') return 'tele'
  return null
}

/**
 * `null` when the camera is not multi-lens: not dual lens, fewer than two
 * lenses (the library `lensCount` wins when given), or no readable lens.
 */
export function planMultifocal(
  analysis: DualLensChannelAnalysis,
  lensCount?: number,
): MultifocalPlan | null {
  if (!analysis.isDualLens) return null
  if (lensCount !== undefined && lensCount < 2) return null

  const byKey = new Map<LensKey, DualLensChannelAnalysis['channels'][number]>()
  for (const info of analysis.channels) {
    const key = lensKeyOf(info.lensType)
    if (key !== null && !byKey.has(key)) byKey.set(key, info)
  }
  if (byKey.size < 2) return null

  const cap = analysis.capabilityChannels
  const ordered = LENS_ORDER.flatMap((key) => {
    const info = byKey.get(key)
    return info === undefined ? [] : [{ key, info }]
  })
  const sharedChannel = new Set(ordered.map((l) => l.info.channel)).size < ordered.length

  // On a shared channel both entries read the channel's flags, so the first
  // lens (wide) takes motion / intercom / presets; zoom stays with whoever reports it.
  const firstOwner = (flag: (i: (typeof ordered)[number]['info']) => boolean): LensKey | null =>
    ordered.find((l) => flag(l.info))?.key ?? null
  const motionOwner = firstOwner((i) => i.hasMotion && cap.motion.includes(i.channel))
  const intercomOwner = firstOwner((i) => i.hasIntercom && cap.intercom.includes(i.channel))
  const presetsOwner = firstOwner((i) => i.hasPresets && cap.presets.includes(i.channel))

  const lenses = ordered.map(({ key, info }): LensPlan => {
    const variant: NativeVideoStreamVariant = key === 'wide' ? 'default' : 'telephoto'
    return {
      key,
      channel: info.channel,
      variant: info.variantType ?? variant,
      motion: motionOwner === key,
      intercom: intercomOwner === key,
      presets: presetsOwner === key,
      zoom: info.hasZoom && cap.zoom.includes(info.channel),
      ptz:
        info.hasPan &&
        info.hasTilt &&
        cap.pan.includes(info.channel) &&
        cap.tilt.includes(info.channel),
    }
  })
  return { lenses, sharedChannel, motionLens: motionLensOf(lenses) }
}

/** The one library call the plan needs: a test hands a fake of exactly this. */
export interface LensAnalysisSource {
  getDualLensChannelInfo(
    channel: number,
    options?: { onNvr?: boolean },
  ): Promise<DualLensChannelAnalysis>
}

/**
 * Read the lens plan of a freshly autodetected `multifocal` camera.
 *
 * A library `lensCount` below two answers without a call. A read that fails is
 * logged and answers `null`: a camera is split per lens only from a lens list
 * that was read completely, never from a guess.
 */
export async function readMultifocalPlan(
  api: LensAnalysisSource,
  lensCount: number | undefined,
  logger: IScopedLogger,
  host: string,
  options?: { onNvr?: boolean; channel?: number },
): Promise<MultifocalPlan | null> {
  if (lensCount !== undefined && lensCount < 2) {
    logger.info('multifocal: single-stream dual-lens camera, created as a plain camera', {
      tags: { host },
      meta: { lensCount },
    })
    return null
  }
  try {
    const analysis = await api.getDualLensChannelInfo(options?.channel ?? 0, {
      onNvr: options?.onNvr === true,
    })
    const plan = planMultifocal(analysis, lensCount)
    if (plan === null) {
      logger.info('multifocal: fewer than two lenses read, created as a plain camera', {
        tags: { host },
        meta: { lensCount: lensCount ?? null, lenses: analysis.channels.length },
      })
    }
    return plan
  } catch (err) {
    logger.warn('multifocal: lens analysis failed, created as a plain camera', {
      tags: { host },
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
}

// ── Addressing one lens on the wire ──────────────────────────────────────────

/** Where one lens answers: the persisted `lens` of a per-lens camera. */
export interface LensAddress {
  readonly key: LensKey
  readonly channel: number
  readonly variant: NativeVideoStreamVariant
}

export interface VideoStreamOptionsRequest {
  readonly channel: number
  readonly onNvr: boolean
  readonly lens?: NativeVideoStreamVariant
}

/**
 * The argument of the library's `buildVideoStreamOptions` for one camera.
 *
 * - a hub child with no lens: its channel, behind an NVR (as before);
 * - a camera with a lens: that lens's channel and variant, so the tele lens
 *   never reads the wide streams; `onNvr` only when a hub carries it;
 * - anything else: `undefined`, the library's own default (channel 0).
 */
export function videoStreamOptionsRequest(input: {
  readonly lens: LensAddress | null
  /** The camera's own channel when it is a hub child, else `null`. */
  readonly hubChannel: number | null
}): VideoStreamOptionsRequest | undefined {
  const { lens, hubChannel } = input
  if (lens !== null) {
    return { channel: lens.channel, onNvr: hubChannel !== null, lens: lens.variant }
  }
  if (hubChannel !== null) return { channel: hubChannel, onNvr: true }
  return undefined
}

export interface SnapshotLensOptions {
  readonly variant?: NativeVideoStreamVariant
  readonly onNvr?: boolean
}

/** The lens part of a `getSnapshot` call; empty for a camera with no lens. */
export function snapshotLensOptions(lens: LensAddress | null, onNvr: boolean): SnapshotLensOptions {
  if (lens === null) return {}
  return { variant: lens.variant, ...(onNvr ? { onNvr: true } : {}) }
}

/**
 * The lens that owns motion, read from the lens flags themselves so a plan has ONE source: hub
 * attach and event routing follow `lensOwns('motion')`, which is these same flags. With no
 * flagged lens the wide lens keeps it.
 */
export function motionLensOf(lenses: readonly LensPlan[]): LensKey {
  return lenses.find((l) => l.motion)?.key ?? 'wide'
}

/**
 * The lenses of a multi-lens camera behind a hub. The hub exposes ONE channel for the camera, so
 * both lenses answer on it and are told apart by the stream variant. The library analysis is not
 * reachable through a hub, so the split follows the layout the library documents: the wide lens
 * owns motion, intercom and presets, the tele lens owns zoom and pan/tilt.
 */
export function hubLensPlan(channel: number): MultifocalPlan {
  const lenses: readonly LensPlan[] = [
    {
      key: 'wide',
      channel,
      variant: 'default',
      motion: true,
      intercom: true,
      presets: true,
      zoom: false,
      ptz: false,
    },
    {
      key: 'tele',
      channel,
      variant: 'telephoto',
      motion: false,
      intercom: false,
      presets: false,
      zoom: true,
      ptz: true,
    },
  ]
  return { lenses, sharedChannel: true, motionLens: motionLensOf(lenses), defaulted: true }
}
