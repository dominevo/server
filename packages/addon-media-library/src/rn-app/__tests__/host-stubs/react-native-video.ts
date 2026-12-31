import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { fakeHost } from './fake-host.js'

/** The enum values of the host's react-native-video, for the plugin's specs (the host provides the real one). */
export enum SelectedTrackType {
  SYSTEM = 'system',
  DISABLED = 'disabled',
  TITLE = 'title',
  LANGUAGE = 'language',
  INDEX = 'index',
}

interface VideoProps {
  readonly source?: { readonly uri?: string; readonly startPosition?: number }
  readonly onBuffer?: (data: { isBuffering: boolean }) => void
  readonly onError?: (e: unknown) => void
  readonly onLoad?: (data: {
    duration: number
    audioTracks: readonly unknown[]
    textTracks: readonly unknown[]
  }) => void
  readonly onProgress?: (data: { currentTime: number }) => void
  readonly onEnd?: () => void
  readonly onAudioBecomingNoisy?: () => void
  readonly onPictureInPictureStatusChanged?: (data: { isActive: boolean }) => void
  readonly paused?: boolean
  readonly volume?: number
  readonly muted?: boolean
}

interface VideoHandle {
  readonly seek: (seconds: number) => void
  readonly enterPictureInPicture: () => void
}

/** Draws nothing: it records the props it was given and every jump it was asked for. */
const Video = forwardRef<VideoHandle, VideoProps>((p, ref) => {
  useImperativeHandle(ref, () => ({
    seek: (seconds: number) => {
      fakeHost.seeks.push(seconds)
    },
    enterPictureInPicture: () => undefined,
  }))
  useEffect(() => {
    fakeHost.videosMounted += 1
    fakeHost.videosOpen += 1
    return () => {
      fakeHost.videosOpen -= 1
    }
  }, [])
  fakeHost.video = p
  if (p.source?.uri !== undefined && fakeHost.videoSources.at(-1) !== p.source.uri)
    fakeHost.videoSources.push(p.source.uri)
  return null
})
export default Video
