import { createElement } from 'react'

interface ImageSource {
  readonly uri?: string
}

/**
 * Every source object an image was handed, in order. The real web image fetches a source that
 * carries headers again whenever the OBJECT changes, so a spec reads identity here, not the URL.
 */
export const imageSources: ImageSource[] = []
export function resetImageSources(): void {
  imageSources.length = 0
}

export function Image(p: {
  readonly source?: ImageSource
  readonly onError?: () => void
}): ReturnType<typeof createElement> {
  if (p.source !== undefined) imageSources.push(p.source)
  return createElement('img', { src: p.source?.uri, onError: () => p.onError?.() })
}
