/** `expo-image` as a plain DOM image, for the specs that mount a component in jsdom. */
import React from 'react'

export const Image = (p: {
  readonly source: { readonly uri: string }
  readonly onError?: () => void
}): React.JSX.Element =>
  React.createElement('img', { src: p.source.uri, 'data-stage': 'picture', onError: p.onError })
