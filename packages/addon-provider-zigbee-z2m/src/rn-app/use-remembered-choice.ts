/**
 * use-remembered-choice — which Zigbee network the person picked, kept on this device per hub and person. It is a choice, not a
 * place: a link that opens the app does not end it. It is never deleted here, so a network that is missing from one answer
 * is the chosen one again when it returns.
 */
import { useCallback, useEffect, useState } from 'react'
import { useKitStorage } from '@dominevo/viewer-kit'

/** How long the app waits for this device before it goes on with its default. */
export const CHOICE_READ_TIMEOUT_MS = 1_000

export interface RememberedChoice {
  /** `false` while the stored choice is not read yet: neither a choice nor "none". */
  readonly ready: boolean
  readonly value: string | null
  readonly choose: (value: string) => void
}

interface ChoiceState {
  readonly ready: boolean
  readonly value: string | null
}

export function useRememberedChoice(namespace: string, key: string): RememberedChoice {
  const storage = useKitStorage(namespace)
  const [state, setState] = useState<ChoiceState>({ ready: false, value: null })
  /** What the person picked in this run; written once the storage can take it. */
  const [picked, setPicked] = useState<string | null>(null)

  useEffect(() => {
    // The first to come settles it: a late answer must not move a person who is already in the app.
    const settle = (value: string | null): void =>
      setState((prev) => (prev.ready ? prev : { ready: true, value }))
    const timer = setTimeout(() => settle(null), CHOICE_READ_TIMEOUT_MS)
    if (storage.ready) {
      // Unreadable: the default is a complete screen, nothing to tell the person.
      storage.getItem(key).then(settle, () => settle(null))
    }
    return () => clearTimeout(timer)
  }, [storage, key])

  useEffect(() => {
    if (picked === null || !storage.ready) return
    // Not written: the choice holds for this run.
    storage.setItem(key, picked).catch(() => undefined)
  }, [picked, storage, key])

  const choose = useCallback((value: string): void => {
    setPicked(value)
    setState({ ready: true, value })
  }, [])
  return { ...state, choose }
}
