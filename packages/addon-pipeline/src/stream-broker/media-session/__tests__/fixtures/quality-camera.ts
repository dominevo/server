import type { Tier } from '../../../webrtc/adaptive-controller.js'
import type { QualityStep } from '../../live-source.js'
import type { CameraShape } from './synthetic-camera.js'

export const FRAME_MS = 40
const GOP = 50
/** A keyframe weighs as much as so many other pictures. */
const KEYFRAME_IS = 8

export const shapeOf = (kbps: number): CameraShape => {
  const perGop = (kbps / 8) * GOP * FRAME_MS
  const pictureBytes = Math.round(perGop / (GOP - 1 + KEYFRAME_IS))
  return { gop: GOP, pictureBytes, keyframeBytes: pictureBytes * KEYFRAME_IS }
}

/** What each step of the camera takes: 4K, full HD, a sub stream, and the conversion to 360 lines. */
export const CAMERA_KBPS: Readonly<Record<QualityStep, number>> = {
  high: 6_000,
  mid: 1_800,
  low: 700,
  smallest: 400,
}

export const TIERS: readonly Tier[] = ['high', 'mid', 'low']
const STEPS: readonly QualityStep[] = [...TIERS, 'smallest']
/** 0 for the best. */
export const rankOf = (step: QualityStep): number => STEPS.indexOf(step)

/** What was on the wire, and from when. */
export interface Served {
  readonly at: number
  readonly step: QualityStep
}

export const servedAt = (served: readonly Served[], at: number): QualityStep =>
  served.findLast((one) => one.at <= at)?.step ?? 'low'
