/**
 * Attaching a live WebRTC stream to the visible <video>, shared by the
 * server-offer and client-offer connect paths and the tier re-offer swap.
 */

/**
 * Silence (or restore) a live WebRTC stream FOR REAL.
 *
 * `video.muted` alone is not enough: iOS WebKit keeps playing a
 * `MediaStream`'s audio track through a muted element, which is why live audio
 * kept sounding under recorded playback on the viewer. Gating the audio TRACK
 * (`track.enabled`) is what actually stops it, so both are set together — and
 * re-applied at every stream swap, because a freshly-attached stream arrives
 * with its tracks enabled whatever the element says.
 */
export function applyStreamMute(video: HTMLVideoElement, muted: boolean): void {
  video.muted = muted
  const stream = video.srcObject
  if (stream instanceof MediaStream) {
    for (const track of stream.getAudioTracks()) track.enabled = !muted
  }
}

/** Point the element at `stream`, re-apply the mute state and start playback. */
export function attachStreamToVideo(
  video: HTMLVideoElement,
  stream: MediaStream,
  muted: boolean,
  onPlayRejected?: (error: unknown) => void,
): void {
  video.srcObject = stream
  applyStreamMute(video, muted)
  // Chrome will not auto-play a MediaStream that has no data yet, so play() is
  // called on every attach; a rejection is logged, never thrown.
  video.play().catch((error: unknown) => onPlayRejected?.(error))
}

export interface IncomingTrackInput {
  readonly stream: MediaStream
  readonly track: MediaStreamTrack
  /** The visible element, or null while unmounted. */
  readonly video: HTMLVideoElement | null
  readonly muted: boolean
  /** Make-before-break reconnect: the first track promotes the new connection. */
  readonly seamless: boolean
  readonly swappedIn: boolean
  readonly swapIn: () => void
  readonly onPlayRejected?: (error: unknown) => void
}

/**
 * One `ontrack` event. Tracks arrive one by one (video first, audio later), so
 * in the seamless path only the FIRST track swaps the connection in; every
 * later track must re-attach the stream — otherwise the element keeps a
 * snapshot of the stream taken before its audio track existed and the video
 * returns after a reconnect without sound.
 */
export function handleIncomingTrack(input: IncomingTrackInput): void {
  input.stream.addTrack(input.track)
  if (input.seamless && !input.swappedIn) {
    input.swapIn()
    return
  }
  if (input.video) {
    attachStreamToVideo(input.video, input.stream, input.muted, input.onPlayRejected)
  }
}
