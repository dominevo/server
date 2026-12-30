/** A playhead that was sent to a picture lies less than this behind its start. */
const SAME_PICTURE_S = 0.015

/** Told of each picture as it is drawn, with its media time in seconds. @returns stops it. */
export function watchPictures(
  video: HTMLVideoElement,
  drawn: (mediaSeconds: number) => void,
): () => void {
  if (!('requestVideoFrameCallback' in video)) return watchPlayhead(video, drawn)
  let request = 0
  let toldS: number | null = null
  const tell = (mediaSeconds: number): void => {
    toldS = mediaSeconds
    drawn(mediaSeconds)
  }
  const next = (): void => {
    request = video.requestVideoFrameCallback((_now, { mediaTime }) => {
      next()
      tell(mediaTime)
    })
  }
  next()
  const stopResting = watchResting(video, (atS) => {
    if (toldS === null || Math.abs(atS - toldS) > SAME_PICTURE_S) tell(atS)
  })
  return () => {
    stopResting()
    video.cancelVideoFrameCallback(request)
  }
}

/**
 * Of two pictures within one refresh of the screen the browser tells only the first. While it plays the
 * next one makes up for that; where the playhead was sent to stand, nothing would.
 */
function watchResting(video: HTMLVideoElement, rests: (atSeconds: number) => void): () => void {
  let frame = 0
  const isResting = (): boolean =>
    video.paused && !video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  const look = (): void => {
    cancelAnimationFrame(frame)
    if (!video.paused) return
    // By the second one the picture is on the screen, and was told if it ever is.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (isResting()) rests(video.currentTime)
      })
    })
  }
  video.addEventListener('seeked', look)
  return () => {
    cancelAnimationFrame(frame)
    video.removeEventListener('seeked', look)
  }
}

/** A browser that does not tell: the playhead moved, and there is a picture under it. */
function watchPlayhead(video: HTMLVideoElement, drawn: (mediaSeconds: number) => void): () => void {
  const listeners = new AbortController()
  const look = (): void => {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) drawn(video.currentTime)
  }
  for (const event of ['loadeddata', 'timeupdate', 'seeked']) {
    video.addEventListener(event, look, { signal: listeners.signal })
  }
  return () => listeners.abort()
}
