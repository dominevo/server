/**
 * The layout a shell takes, chosen from the width of ITS container (a dialog
 * column, a side panel, a popover) and not the viewport's.
 */
import { type RefObject, useEffect, useState } from 'react'

export type ShellLayout = 'wide' | 'narrow' | 'phone'

/** Below this container width the picked items leave their column. */
export const SHELL_NARROW_BELOW_PX = 720

export function layoutForWidth(widthPx: number, coarsePointer: boolean): ShellLayout {
  if (widthPx >= SHELL_NARROW_BELOW_PX) return 'wide'
  return coarsePointer ? 'phone' : 'narrow'
}

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(pointer: coarse)').matches
}

/**
 * `forced` wins. Otherwise the layout follows the observed width; before the
 * first measurement (and where no ResizeObserver exists) it is `wide`.
 */
export function useContainerLayout(
  ref: RefObject<HTMLElement | null>,
  forced: ShellLayout | undefined,
): ShellLayout {
  const [measured, setMeasured] = useState<ShellLayout>('wide')
  useEffect(() => {
    const el = ref.current
    if (forced !== undefined || el === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth
      setMeasured(layoutForWidth(width, isCoarsePointer()))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, forced])
  return forced ?? measured
}
