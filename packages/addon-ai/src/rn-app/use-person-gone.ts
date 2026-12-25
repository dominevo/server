/**
 * use-person-gone — tells the app that the person who was here is not any more: signed out, or somebody else.
 *
 * The shell unmounts its apps at both, which already ends the conversation. This is the app's own answer, so a
 * conversation never depends on the frame going away. The kit names no person; its per-person store is another object
 * for each one and not ready while nobody is known. Only that is looked at: nothing is read from it or written to it.
 */
import type { KitStorage } from '@dominevo/viewer-kit'
import { useLayoutEffect, useRef } from 'react'
import { useKitStorage } from './kit-parts.js'

/** `onGone` runs before the change is painted. Becoming known for the first time is not a change. */
export function usePersonGone(onGone: () => void): void {
  const store = useKitStorage('chat')
  const known = useRef<KitStorage | null>(null)
  useLayoutEffect(() => {
    if (known.current !== null && known.current !== store) onGone()
    known.current = store.ready ? store : null
  }, [store, onGone])
}
