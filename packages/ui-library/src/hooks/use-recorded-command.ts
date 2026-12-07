/**
 * Send recorded-playback commands over the hero player's WebRTC session, and
 * start that session when the player is stopped.
 *
 * Recordings and clips play over WebRTC only. A click on the timeline or a
 * clip while the live player is stopped is therefore not a no-op and not a
 * second player: the provider HOLDS the intent, asks the player to start its
 * session, and sends the commands the moment the control channel opens. The
 * newest intent on the page wins, whichever consumer asked. An intent that
 * cannot be delivered says why (`failure`) and writes the same reason to the
 * console — a held intent is never dropped silently. After delivery, a broker
 * that answers `error` for THIS intent surfaces as `playbackError`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRecordedPlayback } from '../contexts/recorded-playback'
import { useUiText } from '../contexts/ui-text'
import type { RecordedControlCommand } from '../lib/recorded-control-protocol'

export { PLAYER_GRACE_MS, SESSION_OPEN_TIMEOUT_MS } from '../contexts/recorded-playback'

export interface RecordedCommandHandle {
  /** Send now when the channel is open, else hold, start the session, send on open. */
  readonly submit: (commands: readonly RecordedControlCommand[]) => void
  /** True while THIS hook's latest intent waits for the session to open. */
  readonly pending: boolean
  /** The named reason this hook's latest intent could not be delivered, or null. */
  readonly failure: string | null
  /** The broker's word when it could not play what this hook asked for, or null. */
  readonly playbackError: string | null
  readonly clearFailure: () => void
}

export function useRecordedCommand(deviceId: number | undefined): RecordedCommandHandle {
  const t = useUiText()
  const {
    submitIntent,
    cancelIntent,
    heldIntentId,
    activeIntentId,
    intentFailure,
    clearIntentFailure,
    mode,
  } = useRecordedPlayback()
  const [myId, setMyId] = useState<number | null>(null)
  const myIdRef = useRef<number | null>(null)

  const submit = useCallback(
    (commands: readonly RecordedControlCommand[]): void => {
      const id = submitIntent(commands, deviceId)
      myIdRef.current = id
      setMyId(id)
    },
    [submitIntent, deviceId],
  )

  // An owner that unmounts mid-hold takes its intent with it.
  useEffect(
    () => () => {
      if (myIdRef.current !== null) cancelIntent(myIdRef.current)
    },
    [cancelIntent],
  )

  const mine = myId !== null
  return {
    submit,
    pending: mine && heldIntentId === myId,
    failure: mine && intentFailure?.id === myId ? intentFailure.message : null,
    playbackError:
      mine && mode === 'error' && activeIntentId === myId
        ? t(
            'uiLibrary.recordedCommand.playbackError',
            'The player could not play this recording — the source has no playable file for it.',
          )
        : null,
    clearFailure: clearIntentFailure,
  }
}
