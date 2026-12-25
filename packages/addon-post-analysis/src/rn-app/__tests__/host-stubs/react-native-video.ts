/** `react-native-video` as a DOM element that says what it was told, for the specs that mount a component in jsdom. */
import React from 'react'

const Video = (p: {
  readonly source: { readonly uri: string }
  readonly paused?: boolean
  readonly controls?: boolean
  readonly onEnd?: () => void
  readonly onError?: (e: unknown) => void
}): React.JSX.Element =>
  React.createElement('video', {
    'data-src': p.source.uri,
    'data-paused': String(p.paused === true),
    onEnded: p.onEnd,
    onError: p.onError,
  })
export default Video
