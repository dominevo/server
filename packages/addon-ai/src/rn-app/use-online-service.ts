/**
 * use-online-service — the service online that answers for the hub under Automatic, as the hub says it now
 * (planning#1665). Asked only while one does, and again after each answer.
 */
import { useEffect, useState } from 'react'
import type { HomeReader } from './use-home-reader.js'

/** `null`: nothing online answers, or the hub has not said its name. `moment` changes when it may have another. */
export function useOnlineService(
  reader: HomeReader,
  online: boolean,
  moment: string,
): string | null {
  const [service, setService] = useState<string | null>(null)
  // `moment` only says when to read again.
  useEffect(() => {
    if (!online) return undefined
    let current = true
    void reader.consent().then((now) => {
      if (current) setService(now?.destination.provider ?? null)
    })
    return () => {
      current = false
    }
  }, [reader, online, moment])
  return online ? service : null
}
