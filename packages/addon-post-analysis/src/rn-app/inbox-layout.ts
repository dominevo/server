/**
 * inbox-layout — how the History list is drawn, remembered per person (planning#1600). The choice is stored under
 * its NAME with the kit's storage (this device, keyed by the hub and the signed-in person), so a further layout
 * joins the list below and nothing stored changes meaning. A name this version does not know reads as expanded.
 */

import { useKitStorage } from '@dominevo/viewer-kit'
import { useCallback, useEffect, useRef, useState } from 'react'

export const INBOX_LAYOUTS = ['timeline', 'compact', 'expanded'] as const
export type InboxLayout = (typeof INBOX_LAYOUTS)[number]
export const DEFAULT_INBOX_LAYOUT: InboxLayout = 'expanded'

const NAMESPACE = 'notifications'
const KEY = 'inbox-layout'

export function parseInboxLayout(stored: string | null): InboxLayout {
  return INBOX_LAYOUTS.find((name) => name === stored) ?? DEFAULT_INBOX_LAYOUT
}

export function useInboxLayout(): readonly [InboxLayout, (next: InboxLayout) => void] {
  const storage = useKitStorage(NAMESPACE)
  const [layout, setLayout] = useState<InboxLayout>(DEFAULT_INBOX_LAYOUT)
  /** The person chose before the stored value was read: their choice stands. */
  const chosen = useRef(false)

  useEffect(() => {
    if (!storage.ready) return
    let live = true
    storage.getItem(KEY).then(
      (stored) => {
        if (live && !chosen.current) setLayout(parseInboxLayout(stored))
      },
      // Unreadable: the default layout is a complete screen, nothing to tell the person.
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [storage])

  const choose = useCallback(
    (next: InboxLayout): void => {
      chosen.current = true
      setLayout(next)
      if (storage.ready) storage.setItem(KEY, next).catch(() => undefined)
    },
    [storage],
  )
  return [layout, choose]
}
