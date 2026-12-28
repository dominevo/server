/** Told of each picture as it is drawn, with its media time in seconds. @returns stops it. */
export function watchPictures(
  video: HTMLVideoElement,
  drawn: (mediaSeconds: number) => void,
): () => void {
  if (!('requestVideoFrameCallback' in video)) return watchPlayhead(video, drawn)
  let request = 0
  const next = (): void => {
    request = video.requestVideoFrameCallback((_now, { mediaTime }) => {
      next()
      drawn(mediaTime)
    })
  }
  next()
  return () => video.cancelVideoFrameCallback(request)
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
