/**
 * use-home-consent — which service online answers for the hub, and whether it may get what is read in the home, as the
 * hub says it now (planning#1665). Asked only while the hub answers with a service online, and again after each answer.
 */
import { useCallback, useEffect, useState } from 'react'
import type { HomeConsent } from './home-looks.js'
import type { HomeReader } from './use-home-reader.js'

export interface HomeConsentView {
  /** `null`: nothing online answers, or the hub has not said yet. */
  readonly consent: HomeConsent | null
  /** Takes the yes back. `false`: the hub did not hear it, and the yes still stands. */
  readonly takeBack: () => Promise<boolean>
}

/** `moment` changes when the hub may have something else to say. */
export function useHomeConsent(
  reader: HomeReader,
  online: boolean,
  moment: string,
): HomeConsentView {
  const [consent, setConsent] = useState<HomeConsent | null>(null)
  const [asked, setAsked] = useState(0)
  // `moment` and `asked` only say when to read again.
  useEffect(() => {
    if (!online) return undefined
    let current = true
    void reader.consent().then((now) => {
      if (current) setConsent(now)
    })
    return () => {
      current = false
    }
  }, [reader, online, moment, asked])
  const shown = online ? consent : null
  const id = shown?.destination.destinationId ?? null
  const takeBack = useCallback(async () => {
    const heard = id !== null && (await reader.takeBack(id))
    setAsked((count) => count + 1)
    return heard
  }, [reader, id])
  return { consent: shown, takeBack }
}
