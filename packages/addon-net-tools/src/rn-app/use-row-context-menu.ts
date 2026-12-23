/**
 * useRowContextMenu — a right click on one of the app's table rows (web and desktop). The kit's table owns
 * its rows, so the app listens on the document and recognises its own rows by their marker
 * (`net-context-menu`). On a phone there is no document and nothing is registered.
 */
import { useEffect, useRef } from 'react'
import { rowKeyAt } from './net-context-menu.js'

export function useRowContextMenu(
  /** The marker prefix of THIS list's rows; another list on the page uses another. */
  prefix: string,
  enabled: boolean,
  onRow: (key: string) => void,
): void {
  const handler = useRef(onRow)
  handler.current = onRow
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return
    const listener = (event: MouseEvent): void => {
      const key = rowKeyAt(event.target instanceof Element ? event.target : null, prefix)
      if (key === null) return
      // The app's menu takes the place of the browser's on a row, and only there.
      event.preventDefault()
      handler.current(key)
    }
    document.addEventListener('contextmenu', listener)
    return () => document.removeEventListener('contextmenu', listener)
  }, [prefix, enabled])
}
