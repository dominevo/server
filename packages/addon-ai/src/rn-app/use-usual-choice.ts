/**
 * use-usual-choice — who answers a new chat of this person, kept on the hub (planning#1665). Read when the app opens
 * and at each new chat, and after a read that did not go well when the kit says that something changed, as when the hub
 * is there again; what is known stays while it is read again. An open chat never follows a change of it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { UsualChoice } from './home-looks.js'
import type { HomeReader, UsualSaved } from './use-home-reader.js'

export interface UsualView {
  /** `null`: not known. */
  readonly choice: UsualChoice | null
  /** The last read did not go well. */
  readonly failed: boolean
  readonly readAgain: () => void
  readonly save: (chat: string) => Promise<UsualSaved>
  /** The hub took this word about their own accounts. */
  readonly tookFirst: (ownFirst: boolean) => void
  /** The person it was of is gone. */
  readonly forget: () => void
}

/** `asked`: this viewer can pick at all. `moment` changes when to read again. `revision`: the kit's. */
export function useUsualChoice(
  reader: HomeReader,
  asked: boolean,
  moment: string,
  revision: number,
): UsualView {
  const [choice, setChoice] = useState<UsualChoice | null>(null)
  /** The revision at which the last read, if it did not go well, began. */
  const [failedAt, setFailedAt] = useState<number | null>(null)
  const latest = useRef(revision)
  useLayoutEffect(() => {
    latest.current = revision
  }, [revision])
  const [again, setAgain] = useState(0)
  /** A read that began before the newest save or person says how it was. */
  const turn = useRef(0)

  useEffect(() => {
    if (!asked) return
    turn.current += 1
    const mine = turn.current
    const beganAt = latest.current
    void reader.usual().then((said) => {
      if (turn.current !== mine) return
      setFailedAt(said === null ? beganAt : null)
      if (said !== null) setChoice(said)
    })
  }, [reader, asked, moment, again])
  useEffect(() => () => void (turn.current += 1), [])

  const readAgain = useCallback(() => setAgain((count) => count + 1), [])
  // Also when it rose while that read was still waiting. Each rise is worth one read.
  useEffect(() => {
    if (failedAt !== null && failedAt !== revision) readAgain()
  }, [failedAt, revision, readAgain])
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
  const tookFirst = useCallback((ownFirst: boolean) => {
    // A read that began before says how it was.
    turn.current += 1
    setChoice((now) => (now === null ? null : { ...now, ownFirst }))
  }, [])
  const forget = useCallback(() => {
    turn.current += 1
    setChoice(null)
    setFailedAt(null)
    readAgain()
  }, [readAgain])
  const failed = failedAt !== null
  return useMemo(
    () => ({ choice, failed, readAgain, save, tookFirst, forget }),
    [choice, failed, readAgain, save, tookFirst, forget],
  )
}
