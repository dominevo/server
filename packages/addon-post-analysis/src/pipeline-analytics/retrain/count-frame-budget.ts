/**
 * The room a camera has for the frame of a count (planning#1650).
 *
 * Nothing in the retrain store expires, so what one camera may hold is bounded in number: a box
 * answer takes a place by marking its track, up to `MAX_STAGING_TRACKS_PER_DEVICE`. A count marks
 * no track, so its frame is let in only while the marked tracks and the open frames of counts together
 * are under that limit. A frame is open until the operator has marked it complete or deleted it.
 *
 * It works one way: marking a track looks at the marked tracks alone, so the frames of counts never
 * refuse an answer about a box, and the two together can pass the limit.
 */
import { MAX_STAGING_TRACKS_PER_DEVICE, type StagingCountQuery } from '../pipeline/track-flags.js'
import { recordingFrameId, type RetrainFrameStore } from './retrain-frame-store.js'

export interface CountFrameBudgetDeps {
  readonly tracks: { countStaging(query: StagingCountQuery): Promise<number> }
  readonly frames: Pick<RetrainFrameStore, 'get' | 'countOpenCountFrames'>
}

export async function hasRoomForCountFrame(
  { tracks, frames }: CountFrameBudgetDeps,
  { deviceId, epochMs }: { readonly deviceId: number; readonly epochMs: number },
): Promise<boolean> {
  const staging = await tracks.countStaging({ deviceId })
  const held = await frames.countOpenCountFrames(deviceId, MAX_STAGING_TRACKS_PER_DEVICE)
  if (staging + held < MAX_STAGING_TRACKS_PER_DEVICE) return true
  // A frame already there takes no new place, whoever answered on it.
  return (await frames.get(recordingFrameId(deviceId, epochMs))) !== null
}
