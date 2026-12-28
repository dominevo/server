/** The host's `expo-image`: a plain picture whose load a spec makes fail. */
import { createElement, type ReactNode } from 'react'

interface ImageProps {
  readonly source: { readonly uri: string }
  readonly onError?: () => void
}
export function Image({ source, onError }: ImageProps): ReactNode {
  return createElement('img', { 'data-testid': 'camera-image', src: source.uri, onError })
}
