/** `expo-image` as a plain DOM image, for the specs that mount a component in jsdom. */
import React from 'react'

/** The source object of every drawing: a new one makes the real component load again. */
export const drawnSources: unknown[] = []
export const Image = (p: {
  readonly source: { readonly uri: string }
  readonly onError?: () => void
}): React.JSX.Element => {
  drawnSources.push(p.source)
  return React.createElement('img', {
    src: p.source.uri,
    'data-stage': 'picture',
    onError: p.onError,
  })
}
