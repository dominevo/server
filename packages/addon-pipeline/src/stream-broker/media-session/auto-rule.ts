import { ADAPTIVE_CONFIG } from '../webrtc/adaptive-config.js'
import type { AdaptiveControllerConfig } from '../webrtc/adaptive-controller.js'
import { VIEWPORT_TILE_MAX_PX } from '../webrtc/adaptive-tier.js'
import type { OpenRequest } from './live-source.js'

/**
 * The ladder of the WebRTC view, with one other number: the link must have confirmed 1.5 times what
 * the next quality needs. There a queue that builds up loses packets and the picture goes on; here
 * nothing is lost, so a link without room to spare makes the picture stand still.
 */
export const AUTO_CONFIG: AdaptiveControllerConfig = {
  ...ADAPTIVE_CONFIG,
  climbCapacityMargin: 1.5,
}

/** A step that could not be had is left out for so long. */
export const STEP_AGAIN_MS = 30_000
/** A reason for not climbing is written again after this. */
export const HOLD_LOG_QUIET_MS = 60_000

/** A view that small shows no more than the lowest quality has, as on the WebRTC view. */
export const isTile = ({ view }: Pick<OpenRequest, 'view'>): boolean =>
  view !== undefined && Math.max(view.width, view.height) < VIEWPORT_TILE_MAX_PX
