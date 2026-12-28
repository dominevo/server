/**
 * nc-tab-guard — a page under the Settings tab strip may veto a tab switch (an unsaved draft). The page
 * registers one async check in the ref the strip owns; the strip awaits it before it changes tab. The rule editor
 * registers the same way, and a link that reaches the open app asks both (`useNcPlaces`).
 */
import { useEffect } from 'react'

/** Resolves `true` when the page may be left. */
export type TabGuard = () => Promise<boolean>

export interface TabGuardRef {
  current: TabGuard | null
}

/** Runs `apply` only when the registered guard (if any) lets the page go. Returns whether it ran. */
export async function changeTab(guard: TabGuardRef, apply: () => void): Promise<boolean> {
  const check = guard.current
  if (check !== null && !(await check())) return false
  apply()
  return true
}

/** The guard of a page whose draft may be unsaved: asks `confirmLeave` only when there is something to lose. */
export function draftGuard(
  needsConfirm: () => boolean,
  confirmLeave: () => Promise<boolean>,
): TabGuard {
  return async () => !needsConfirm() || (await confirmLeave())
}

/** Registers a page's guard on every render (it closes over the current draft) and clears it on unmount. */
export function useTabGuard(ref: TabGuardRef | null, guard: TabGuard): void {
  useEffect(() => {
    if (ref !== null) ref.current = guard
  })
  useEffect(
    () => () => {
      if (ref !== null) ref.current = null
    },
    [ref],
  )
}
