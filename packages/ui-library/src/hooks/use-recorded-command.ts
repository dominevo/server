/**
 * Send recorded-playback commands over the hero player's WebRTC session, and
 * start that session when the player is stopped.
 *
 * Recordings and clips play over WebRTC only. A click on the timeline or a
 * clip while the live player is stopped is therefore not a no-op and not a
 * second player: the commands are HELD, the session is requested, and the held
 * commands are sent the moment the control channel opens. A session that
 * cannot open says why (`failure`) and writes the same reason to the console —
 * a held intent is never dropped silently.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRecordedPlayback } from '../contexts/recorded-playback'
import { useUiText } from '../contexts/ui-text'
import type { RecordedControlCommand } from '../lib/recorded-control-protocol'

/** How long a held command waits for the session before it is reported. */
export const SESSION_OPEN_TIMEOUT_MS = 20_000

export interface RecordedCommandHandle {
  /** Send now when the channel is open, else hold, start the session, send on open. */
  readonly submit: (commands: readonly RecordedControlCommand[]) => void
  /** True while commands wait for the session to open. */
  readonly pending: boolean
  /** The named reason the last submit could not be delivered, or null. */
  readonly failure: string | null
  readonly clearFailure: () => void
}

export function useRecordedCommand(): RecordedCommandHandle {
  const t = useUiText()
  const { channelOpen, send, requestSession, sessionError } = useRecordedPlayback()
  const [held, setHeld] = useState<readonly RecordedControlCommand[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const heldRef = useRef(held)
  heldRef.current = held

  const fail = useCallback((message: string, detail: string): void => {
    console.warn(`[recorded-playback] held command dropped: ${detail}`)
    setHeld(null)
    setFailure(message)
  }, [])

  const deliver = useCallback(
    (commands: readonly RecordedControlCommand[]): void => {
      for (const command of commands) {
        if (!send(command)) {
          fail(
            t(
              'uiLibrary.recordedCommand.channelClosed',
              'The live session closed before the recording could start.',
            ),
            `channel closed while sending ${command.t}`,
          )
          return
        }
      }
    },
    [send, fail, t],
  )

  const submit = useCallback(
    (commands: readonly RecordedControlCommand[]): void => {
      setFailure(null)
      const result = requestSession()
      if (result === 'open') {
        setHeld(null)
        deliver(commands)
        return
      }
      if (result === 'unavailable') {
        fail(
          t(
            'uiLibrary.recordedCommand.noPlayer',
            'There is no live player on this page to play the recording on.',
          ),
          'no player registered to start a session',
        )
        return
      }
      setHeld(commands)
    },
    [requestSession, deliver, fail, t],
  )

  // The open edge: deliver what was held, in order.
  useEffect(() => {
    if (!channelOpen || held === null) return
    setHeld(null)
    deliver(held)
  }, [channelOpen, held, deliver])

  // The player's own words when the session fails to start.
  useEffect(() => {
    if (held === null || sessionError === null) return
    fail(
      t(
        'uiLibrary.recordedCommand.sessionFailed',
        'The live session could not start — {{reason}}',
        { reason: sessionError },
      ),
      `session error: ${sessionError}`,
    )
  }, [held, sessionError, fail, t])

  // A session that neither opens nor errors is still reported.
  useEffect(() => {
    if (held === null) return
    const timer = setTimeout(() => {
      if (heldRef.current === null) return
      fail(
        t(
          'uiLibrary.recordedCommand.sessionTimeout',
          'The live session did not open in time. Try again.',
        ),
        `session did not open within ${String(SESSION_OPEN_TIMEOUT_MS)} ms`,
      )
    }, SESSION_OPEN_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [held, fail, t])

  const clearFailure = useCallback((): void => setFailure(null), [])

  return { submit, pending: held !== null, failure, clearFailure }
}
