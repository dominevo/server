/**
 * Mints a JPEG live link: the claims, snapped to the ladder, signed.
 *
 * Minting spends nothing: no child starts and no camera is touched until the
 * link is FETCHED. The one claim with a consequence — `liveIntent` — is signed
 * into the link, so it is decided here, by an authenticated caller, and cannot
 * be added by whoever later holds the url.
 */
import {
  JPEG_LIVE_MAX_FPS,
  JPEG_LIVE_MIN_FPS,
  type JpegLiveGrant,
  type JpegLiveGrantRequest,
} from '@dominevo/types'

import {
  buildJpegLiveLinkUrl,
  jpegLiveLinkExpiry,
  snapJpegLiveWidth,
  type JpegLiveLinkClaims,
} from './jpeg-live-link.js'

export interface JpegLiveGrantDeps {
  /** The signing secret, or `null` while it cannot be established. */
  readonly secret: () => Promise<string | null>
  /** Root-relative prefix the plane is served at, e.g. `/addon/stream-broker/jpeg`. */
  readonly routePrefix: string
  readonly now?: () => number
}

export function createJpegLiveGrantMinter(
  deps: JpegLiveGrantDeps,
): (input: JpegLiveGrantRequest) => Promise<JpegLiveGrant> {
  const now = deps.now ?? Date.now
  return async (input) => {
    const secret = await deps.secret()
    if (secret === null) {
      throw new Error('jpeg live: the signing secret is not available yet — try again')
    }
    const claims: JpegLiveLinkClaims = {
      deviceId: input.deviceId,
      slot: input.slot,
      width: snapJpegLiveWidth(input.width),
      fps: Math.min(JPEG_LIVE_MAX_FPS, Math.max(JPEG_LIVE_MIN_FPS, input.fps)),
      liveIntent: input.liveIntent === true,
    }
    const expMs = jpegLiveLinkExpiry(now())
    return {
      url: buildJpegLiveLinkUrl({ routePrefix: deps.routePrefix, claims, secret, expMs }),
      expiresAt: expMs,
      slot: claims.slot,
      width: claims.width,
      fps: claims.fps,
      liveIntent: claims.liveIntent,
    }
  }
}
