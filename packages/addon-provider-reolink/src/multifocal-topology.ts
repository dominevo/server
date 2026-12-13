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
  return { lenses, sharedChannel, motionLens: motionOwner ?? 'wide' }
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
