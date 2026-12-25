/**
 * The fold of the admin menu, with a temporary one a page may ask for while it is open (the editor of
 * a dashboard needs the room). The temporary one stands over the person's own choice and is never
 * stored: a reload, a closed tab or the end of the page gives back the menu as the person left it.
 */
import { useEffect, useSyncExternalStore } from 'react'

let temporary: boolean | null = null
const listeners = new Set<() => void>()

function setTemporary(next: boolean | null): void {
  temporary = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export interface MenuFold {
  readonly folded: boolean
  /** The arrow of the menu: during a temporary fold it changes that one, not the person's choice. */
  readonly toggle: () => void
}

/** For the layout: the choice of the person, unless a page folds the menu for now. */
export function useMenuFold(chosen: boolean, choose: (folded: boolean) => void): MenuFold {
  const now = useSyncExternalStore(subscribe, () => temporary)
  const folded = now ?? chosen
  return { folded, toggle: () => (now === null ? choose(!folded) : setTemporary(!folded)) }
}

/** For a page: folds the menu from now until the page goes. `wanted` false asks for nothing. */
export function useFoldMenuWhileOpen(wanted: boolean): void {
  useEffect(() => {
    if (!wanted) return
    setTemporary(true)
    return () => setTemporary(null)
  }, [wanted])
}
