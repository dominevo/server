/**
 * use-sheet-requests — the ONE place the Calendar's top-level sheet is opened, closed and swapped (planning#1474).
 *
 * Every opening (an event, a day's list, New) is a REQUEST. A request:
 *  - waits while the open sheet's own save or delete is being written (it never asks to discard what is being written), then
 *    is judged afresh (a failed save leaves the form open with its error, and the dirty rule applies);
 *  - asks first when the open form holds typed input (the person may keep editing, which drops the request);
 *  - closes what is open, and waits out the dismissal of ANY recent close on native (`remainingDismissMs`) before it
 *    presents, so two native modals never swap in one render; on the web it only yields one tick so the form remounts;
 *  - loses to a newer request, to anything else the person does (`supersede`), and to the screen going away.
 * A request for an event made before the hub answered waits for the answer and is judged by it.
 *
 * A write answered later belongs to the sheet instance it started from (`instance` / `isCurrent`), never to whatever
 * is open when the answer arrives.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { remainingDismissMs, waitMs } from './kit-parts.js'
import { logger } from '@dominevo/viewer-kit'
import type { AnswerState } from './calendar-answers.js'
import type { CalendarEvent } from './calendar-types.js'
import { SHEET_CLOSED, type CalendarSheet } from './calendar-sheet-state.js'

export interface SheetRequestDeps {
  readonly answers: AnswerState
  /** The sheet a tap on this event opens, judged by what is known NOW. */
  readonly sheetForEvent: (event: CalendarEvent) => CalendarSheet
  /** Ask whether to throw away what was typed; true = discard. */
  readonly confirmDiscard: () => Promise<boolean>
}

export interface SheetRequests {
  readonly sheet: CalendarSheet
  readonly sheetError: string | null
  readonly setSheetError: (message: string | null) => void
  /** Swap at once, for a finished write: a request made while it was being written still opens. Not a request. */
  readonly show: (next: CalendarSheet) => void
  /** The person closed the sheet: closes it and drops whatever was still waiting to open. */
  readonly dismiss: () => void
  readonly requestEvent: (event: CalendarEvent) => void
  readonly requestSheet: (next: CalendarSheet) => void
  /**
   * Something wants to take the person away from what is open (a link to a day). Like any request it waits for a write
   * in flight and asks before typed input is thrown away; only then is the sheet closed and `then` run.
   */
  readonly requestLeave: (then: () => void) => void
  /** The person did something else: whatever is still waiting to open is dropped. */
  readonly supersede: () => void
  /** The open sheet's identity, to be checked when a write answers. */
  readonly instance: () => number
  readonly isCurrent: (instance: number) => boolean
  /** Resolves once the dismissal of the last close is over: a notice shown before that lands on the closing modal (native). */
  readonly afterDismiss: () => Promise<void>
  /** Wraps a save or delete so a request waits until it settles. */
  readonly track: <T>(write: Promise<T>) => Promise<T>
  readonly onFormDirtyChange: (dirty: boolean) => void
}

interface RequestOptions {
  /** Judge by the hub's answer: wait for it while it is pending. */
  readonly waitForAnswers: boolean
}

function noop(): void {}

export function useSheetRequests(deps: SheetRequestDeps): SheetRequests {
  const [sheet, setSheet] = useState<CalendarSheet>(SHEET_CLOSED)
  const [sheetError, setSheetError] = useState<string | null>(null)
  const sheetRef = useRef<CalendarSheet>(SHEET_CLOSED)
  const instanceRef = useRef(0)
  const closedAtMs = useRef<number | null>(null)
  const latestDeps = useRef(deps)
  const mounted = useRef(true)
  const ticketRef = useRef(0)
  const formDirty = useRef(false)
  // The save or delete in flight and the sheet it belongs to: only a request that would close THAT sheet waits for it.
  const writing = useRef<{ readonly settled: Promise<void>; readonly instance: number } | null>(null)
  const queued = useRef<(() => CalendarSheet) | null>(null)
  useEffect(() => {
    latestDeps.current = deps
  })

  const show = useCallback((next: CalendarSheet) => {
    if (next.kind === 'closed' && sheetRef.current.kind !== 'closed') closedAtMs.current = Date.now()
    instanceRef.current += 1
    sheetRef.current = next
    setSheetError(null)
    setSheet(next)
  }, [])

  const request = useCallback(
    async (build: () => CalendarSheet, options: RequestOptions, subject: string): Promise<void> => {
      const ticket = ++ticketRef.current
      queued.current = null
      const stale = (): boolean => !mounted.current || ticket !== ticketRef.current
      const native = (): boolean => Platform.OS !== 'web'
      // Native: what is left of the last dismissal. The web has no dismissal to wait out.
      const settleMs = (): number => (native() ? remainingDismissMs(closedAtMs.current, Date.now()) : 0)
      if (options.waitForAnswers && latestDeps.current.answers === 'pending') {
        queued.current = build
        return
      }
      while (writing.current !== null && writing.current.instance === instanceRef.current) {
        await writing.current.settled
        // The write's own continuation (close, or its error) runs before this request is judged.
        await waitMs(0)
        if (stale()) return
      }
      if (sheetRef.current.kind === 'form' && formDirty.current) {
        const discard = await latestDeps.current.confirmDiscard()
        if (stale()) return
        if (!discard) {
          logger.warn('calendar', 'sheet request dropped: the form has unsaved changes and the person kept editing', { subject })
          return
        }
        // The question's own window is going away: it is a close like any other.
        closedAtMs.current = Date.now()
        await waitMs(settleMs())
        if (stale()) return
      }
      const closing = sheetRef.current.kind !== 'closed'
      if (closing) show(SHEET_CLOSED)
      const wait = settleMs()
      if (closing || wait > 0) {
        await waitMs(wait)
        if (stale() || sheetRef.current.kind !== 'closed') return
      }
      show(build())
    },
    [show],
  )

  const requestEvent = useCallback(
    (event: CalendarEvent): void => {
      void request(() => latestDeps.current.sheetForEvent(event), { waitForAnswers: true }, `event:${event.id}`)
    },
    [request],
  )
  const requestSheet = useCallback(
    (next: CalendarSheet): void => {
      void request(() => next, { waitForAnswers: false }, next.kind)
    },
    [request],
  )
  const requestLeave = useCallback(
    (then: () => void): void => {
      void request(
        () => {
          then()
          return SHEET_CLOSED
        },
        { waitForAnswers: false },
        'leave',
      )
    },
    [request],
  )
  const supersede = useCallback(() => {
    ticketRef.current += 1
    queued.current = null
  }, [])

  const dismiss = useCallback(() => {
    supersede()
    show(SHEET_CLOSED)
  }, [show, supersede])

  const track = useCallback(<T>(write: Promise<T>): Promise<T> => {
    const settled = write.then(noop, noop)
    const entry = { settled, instance: instanceRef.current }
    writing.current = entry
    void settled.then(() => {
      if (writing.current === entry) writing.current = null
    })
    return write
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      queued.current = null
    }
  }, [])
  // A tap made before the hub answered is opened by the answer, whatever it is.
  const { answers } = deps
  useEffect(() => {
    if (answers === 'pending' || queued.current === null) return
    const build = queued.current
    queued.current = null
    void request(build, { waitForAnswers: true }, 'queued event')
  }, [answers, request])

  return {
    sheet,
    sheetError,
    setSheetError,
    show,
    dismiss,
    requestEvent,
    requestSheet,
    requestLeave,
    supersede,
    instance: useCallback(() => instanceRef.current, []),
    isCurrent: useCallback((instance: number) => mounted.current && instanceRef.current === instance, []),
    track,
    afterDismiss: useCallback(async () => {
      if (Platform.OS !== 'web') await waitMs(remainingDismissMs(closedAtMs.current, Date.now()))
    }, []),
    onFormDirtyChange: useCallback((dirty: boolean) => {
      formDirty.current = dirty
    }, []),
  }
}
