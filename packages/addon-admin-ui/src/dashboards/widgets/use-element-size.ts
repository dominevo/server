/** The size an element is drawn at; `null` until it is measured. */
import { type RefCallback, useCallback, useState } from 'react'

export interface ElementSize {
  readonly width: number
  readonly height: number
}

export interface MeasuredElement<E extends HTMLElement> {
  /** Follows the element: one that comes later, or comes back, is measured too. */
  readonly ref: RefCallback<E>
  readonly size: ElementSize | null
}

export function useElementSize<E extends HTMLElement>(): MeasuredElement<E> {
  const [size, setSize] = useState<ElementSize | null>(null)
  const ref = useCallback((element: E | null) => {
    if (!element) return undefined
    const measure = (): void => {
      const { width, height } = element.getBoundingClientRect()
      setSize((old) => (old?.width === width && old.height === height ? old : { width, height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, size }
}
