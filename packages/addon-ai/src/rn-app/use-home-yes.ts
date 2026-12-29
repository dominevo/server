/**
 * use-home-yes — the services online this person lets have the data of the home, as the hub says it now, and the way to
 * take that back (planning#1665).
 */
import { useCallback, useEffect, useState } from 'react'
import type { HomeDestination } from './home-looks.js'
import type { HomeReader } from './use-home-reader.js'

export type HomeYes =
  | { readonly kind: 'reading' }
  /** The hub was not heard: that is never "none". */
  | { readonly kind: 'unread' }
  | { readonly kind: 'read'; readonly services: readonly HomeDestination[] }

export interface HomeYesView {
  readonly yes: HomeYes
  readonly readAgain: () => void
  /** Takes every yes back. `false`: the hub did not hear it, and they still stand. */
  readonly takeBack: () => Promise<boolean>
}

export function useHomeYes(reader: HomeReader): HomeYesView {
  const [yes, setYes] = useState<HomeYes>({ kind: 'reading' })
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let current = true
    void reader.given().then((services) => {
      if (current) setYes(services === null ? { kind: 'unread' } : { kind: 'read', services })
    })
    return () => {
      current = false
    }
  }, [reader, again])
  const readAgain = useCallback(() => {
    setYes({ kind: 'reading' })
    setAgain((count) => count + 1)
  }, [])
  const takeBack = useCallback(async () => {
    const heard = await reader.takeBack()
    if (heard) setYes({ kind: 'read', services: [] })
    setAgain((count) => count + 1)
    return heard
  }, [reader])
  return { yes, readAgain, takeBack }
}
