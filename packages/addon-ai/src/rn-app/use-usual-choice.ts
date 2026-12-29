/**
 * use-usual-choice — who answers a new chat of this person, kept on the hub (planning#1665). Read when the app opens
 * and at each new chat; what is known stays while it is read again. An open chat never follows a change of it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UsualChoice } from './home-looks.js'
import type { HomeReader, UsualSaved } from './use-home-reader.js'

export interface UsualView {
  /** `null`: not known. */
  readonly choice: UsualChoice | null
  /** The last read did not go well. */
  readonly failed: boolean
  readonly readAgain: () => void
  readonly save: (chat: string) => Promise<UsualSaved>
  /** The person it was of is gone. */
  readonly forget: () => void
}

/** `asked`: this viewer can pick at all. `moment` changes when to read again. */
export function useUsualChoice(reader: HomeReader, asked: boolean, moment: string): UsualView {
  const [choice, setChoice] = useState<UsualChoice | null>(null)
  const [failed, setFailed] = useState(false)
  const [again, setAgain] = useState(0)
  /** A read that began before the newest save or person says how it was. */
  const turn = useRef(0)

  useEffect(() => {
    if (!asked) return
    turn.current += 1
    const mine = turn.current
    void reader.usual().then((said) => {
      if (turn.current !== mine) return
      setFailed(said === null)
      if (said !== null) setChoice(said)
    })
  }, [reader, asked, moment, again])
  useEffect(() => () => void (turn.current += 1), [])

  const readAgain = useCallback(() => setAgain((count) => count + 1), [])
  const save = useCallback(
    async (chat: string): Promise<UsualSaved> => {
      turn.current += 1
      const mine = turn.current
      const saved = await reader.setUsual(chat)
      if (saved === 'saved' && turn.current === mine)
        setChoice((now) => ({ ownFirst: now?.ownFirst ?? true, chat }))
      // How it is now is asked again: a read it overtook was dropped.
      else readAgain()
      return saved
    },
    [reader, readAgain],
  )
  const forget = useCallback(() => {
    turn.current += 1
    setChoice(null)
    setFailed(false)
    readAgain()
  }, [readAgain])
  return useMemo(
    () => ({ choice, failed, readAgain, save, forget }),
    [choice, failed, readAgain, save, forget],
  )
}
