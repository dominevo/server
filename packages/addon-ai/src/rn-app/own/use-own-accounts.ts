/**
 * use-own-accounts — the person's own accounts as last told by the hub (planning#1699). `null` until it has told them,
 * and for good on a hub that has none of this: nothing about accounts is drawn then, not even that there are none.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OwnAccounts } from './own-accounts.js'
import { type OwnHub, useOwnHub } from './use-own-hub.js'

export interface OwnView {
  readonly own: OwnAccounts | null
  readonly hub: OwnHub
  /** Asks the hub again; `null` = it was not heard, or another read took its place. */
  readonly readAgain: () => Promise<OwnAccounts | null>
  /** The person they were of is gone. */
  readonly forget: () => void
}

/** `moment` changes when to read again; `revision`: the kit's, looked at only after a read that was not heard. */
export function useOwnAccounts(moment: string, revision: number): OwnView {
  const hub = useOwnHub()
  const [own, setOwn] = useState<OwnAccounts | null>(null)
  const [unheardAt, setUnheardAt] = useState<number | null>(null)
  const latest = useRef(revision)
  useEffect(() => {
    latest.current = revision
  }, [revision])
  /** Only the newest read counts. */
  const turn = useRef(0)

  const readAgain = useCallback(async (): Promise<OwnAccounts | null> => {
    turn.current += 1
    const mine = turn.current
    const beganAt = latest.current
    const heard = await hub.read()
    if (turn.current !== mine) return null
    setUnheardAt(heard.kind === 'unheard' ? beganAt : null)
    // What is known stays while the hub is not heard.
    if (heard.kind === 'unheard') return null
    const told = heard.kind === 'read' ? heard.own : null
    setOwn(told)
    return told
  }, [hub])

  useEffect(() => void readAgain(), [readAgain, moment])
  useEffect(() => {
    if (unheardAt !== null && unheardAt !== revision) void readAgain()
  }, [unheardAt, revision, readAgain])
  useEffect(() => () => void (turn.current += 1), [])

  const forget = useCallback(() => {
    turn.current += 1
    setOwn(null)
    setUnheardAt(null)
    void readAgain()
  }, [readAgain])
  return useMemo(() => ({ own, hub, readAgain, forget }), [own, hub, readAgain, forget])
}
