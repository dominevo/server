/** Whether an element is in the part of the page a person sees. */
import { type RefCallback, useCallback, useState } from 'react'

export interface OnScreen<E extends HTMLElement> {
  readonly ref: RefCallback<E>
  readonly onScreen: boolean
}

export function useOnScreen<E extends HTMLElement>(): OnScreen<E> {
  // A browser that cannot tell is taken as seeing it.
  const [onScreen, setOnScreen] = useState(typeof IntersectionObserver === 'undefined')
  const ref = useCallback((element: E | null) => {
    if (!element || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1)
      if (last) setOnScreen(last.isIntersecting)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, onScreen }
}
