import { createElement } from 'react'

export function Image(p: {
  readonly source?: { readonly uri?: string }
}): ReturnType<typeof createElement> {
  return createElement('img', { src: p.source?.uri })
}
