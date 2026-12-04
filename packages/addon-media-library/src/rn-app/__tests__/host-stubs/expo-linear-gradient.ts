import { createElement, type ReactNode } from 'react'

export function LinearGradient(p: {
  readonly children?: ReactNode
}): ReturnType<typeof createElement> {
  return createElement('div', null, p.children)
}
