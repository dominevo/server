/**
 * The ffmpeg words of a smaller picture (`media-renditions`, D1347): one chain and one set of
 * encoder settings, for a film that is being watched and for an offline copy.
 */
import { MEDIA_RENDITION_PICTURE, type MediaRendition } from '../capabilities/media-renditions.js'
import type { FfmpegAudioEncodePlan, FfmpegVideoEncodePlan } from './invocation.js'

/**
 * `watched`: someone waits for it, so it is made fast. `copy`: an offline copy, made slowly and
 * better at the lowest priority.
 */
export type RenditionUse = 'watched' | 'copy'

/** Threads of the encoder: measured, more than four adds nothing to a picture this small. */
export const RENDITION_THREADS: Readonly<Record<RenditionUse, number>> = { watched: 4, copy: 2 }

/** The encoder of a rendition. The filter is `renditionFilter`: the plan carries no scale. */
export function renditionVideoPlan(
  rendition: MediaRendition,
  use: RenditionUse,
): FfmpegVideoEncodePlan {
  const { encoder, profile, level, pixelFormat } = MEDIA_RENDITION_PICTURE
  return {
    kind: 'encode',
    encoder,
    preset: use === 'watched' ? 'veryfast' : 'medium',
    profile,
    level,
    pixelFormat,
    // The film's own pictures at their own times: none added, none dropped.
    fpsMode: 'passthrough',
    bitrateKbps: rendition.videoKbps,
    rateControl: { kind: 'cap', vbvSeconds: 2, targetFraction: 0.9 },
  }
}

export function renditionAudioPlan(rendition: MediaRendition): FfmpegAudioEncodePlan {
  return {
    kind: 'encode',
    codec: 'aac',
    bitrateKbps: rendition.audioKbps,
    channels: 2,
    sampleRateHz: MEDIA_RENDITION_PICTURE.audioSampleRateHz,
    dropBeforeZero: true,
  }
}

/**
 * HDR to SDR, measured on the pinned build's `zscale` and `tonemap`: linear light, the BT.709
 * primaries, the curve, then the BT.709 transfer and matrix in the TV range.
 */
const TONEMAP_CHAIN =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv'

/**
 * Fit inside the box, never enlarge, even sides; then HDR to SDR when the source is HDR (on the
 * small picture: four times cheaper than before the scale); then eight bits.
 */
export function renditionFilter(rendition: MediaRendition, tonemap: boolean): string {
  const { width, height } = rendition
  return [
    `scale='min(${String(width)},iw)':'min(${String(height)},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    ...(tonemap ? [TONEMAP_CHAIN] : []),
    `format=${MEDIA_RENDITION_PICTURE.pixelFormat}`,
  ].join(',')
}

/**
 * A keyframe at each of these times of the film and nowhere else by the clock. A millisecond early:
 * the picture AT the time is the one that must be the keyframe, whatever the rounding.
 */
export function keyframesAt(timesSec: readonly number[]): string {
  return timesSec.map((time) => Math.max(0, time - 0.001).toFixed(3)).join(',')
}
