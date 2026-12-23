import { fakeHost } from './fake-host.js'

/** The enum values of the host's react-native-video, for the plugin's specs (the host provides the real one). */
export enum SelectedTrackType {
  SYSTEM = 'system',
  DISABLED = 'disabled',
  TITLE = 'title',
  LANGUAGE = 'language',
  INDEX = 'index',
}

const Video = (p: {
  readonly source?: { readonly uri?: string }
  readonly onError?: (e: unknown) => void
  readonly paused?: boolean
  readonly volume?: number
  readonly muted?: boolean
}): null => {
  fakeHost.video = p
  if (p.source?.uri !== undefined && fakeHost.videoSources.at(-1) !== p.source.uri)
    fakeHost.videoSources.push(p.source.uri)
  return null
}
export default Video
