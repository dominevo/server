/**
 * RecordedPlayback — shared context wiring the hero player's
 * `dominevo-control` RTCDataChannel to the Recording timeline (R9).
 *
 * The hero `StreamPanel` (host side) BINDS the channel that
 * `CameraStreamPlayer` opens on the live WebRTC session; the Recording
 * widget's `RecordingTimeline` (controller side) SENDS frame-push playback
 * commands over it (seek / scrubCommit / setRate / goLive — the broker's
 * `TimelineSession` drives the `RecordedFeeder` on the SAME session, so
 * recorded frames arrive on the same `<video>` element) and OBSERVES the
 * server's playback state + ~1 Hz position reports.
 *
 * This is the admin-ui port of the shipped viewer's recorded path
 * (srcV2 → embed → `dominevo-control`) and the ONLY recorded path: recordings
 * and clips play over the WebRTC session, never through HLS.
 *
 * A control asked while the player is stopped does not drop: a caller submits
 * an INTENT (`submitIntent`, through `useRecordedCommand`); the provider holds
 * it, asks the player to start its session, and sends it once the channel
 * opens. The newest intent wins — a held clip and a held timeline seek never
 * both play — and an intent that cannot be delivered says why (`intentFailure`)
 * and logs the same reason.
 *
 * Built on `createSharedContext` (NOT a plain `createContext`) so it crosses
 * the Module-Federation boundary — the same mechanism every shared context uses.
 * Consumers outside a provider get the inert default: `bindControlChannel`
 * is null (StreamPanel then opens NO datachannel — plain live player) and
 * `channelOpen` is false.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type JSX,
} from 'react'
import { useUiText } from './ui-text'
import { createSharedContext } from '../lib/shared-context'
import { PresentedPlayhead, type PresentedVideoLike } from '../playback/presented-playhead'
import {
  parseRecordedServerMessage,
  serializeRecordedCommand,
  type RecordedControlCommand,
  type RecordedPlaybackMode,
} from '../lib/recorded-control-protocol'

/** How long a held intent waits for the session to open before it is reported. */
export const SESSION_OPEN_TIMEOUT_MS = 20_000
/** How long a held intent waits for a player to register before "no player". */
export const PLAYER_GRACE_MS = 1_500

/** Commands after which the RTP→epoch anchor is no longer true. */
const ANCHOR_BREAKING: ReadonlySet<string> = new Set([
  'playRecorded',
  'playClip',
  'seek',
  'scrubCommit',
  'setRate',
  'goLive',
])

/** Commands that supersede an intent still waiting for a channel. */
const INTENT_SUPERSEDING: ReadonlySet<string> = new Set([
  'playRecorded',
  'playClip',
  'seek',
  'scrubCommit',
  'goLive',
])

/** A command batch waiting for the control channel to open. */
interface HeldIntent {
  readonly id: number
  readonly deviceId: number | undefined
  readonly commands: readonly RecordedControlCommand[]
}

/** Why an intent could not be delivered, tied to the intent that asked. */
export interface IntentFailure {
  readonly id: number
  readonly message: string
}

export interface RecordedPlaybackContextValue {
  /**
   * Host-side binding for the player's `onControlChannel` prop. `null` in the
   * inert default — a StreamPanel outside the provider passes `undefined` to
   * the player and no datachannel is created (behaviour unchanged).
   */
  readonly bindControlChannel: ((channel: RTCDataChannel) => void) | null
  /** True while a bound channel is open — frame-push control is available. */
  readonly channelOpen: boolean
  /** Last server-reported playback mode (`live` until told otherwise). */
  readonly mode: RecordedPlaybackMode
  /** Last server-reported playback position (~1 Hz), or null while live. */
  readonly positionMs: number | null
  /**
   * The recorded epoch of the frame the browser is SHOWING (at most one update
   * per 200 ms), or null while the hub sends no RTP stamp, the engine exposes
   * none, or a pointer move is awaiting its first `position`. Callers fall back
   * to `positionMs`, the hub's send cursor.
   */
  readonly presentedMs: number | null
  /** Send a control command. Returns false when the channel isn't open. */
  readonly send: (cmd: RecordedControlCommand) => boolean
  /**
   * Submit an intent: send now when the channel is open, else hold it, start
   * the player's session and send on open. Returns the intent's id; a newer
   * intent replaces a held one. `deviceId` tags the log lines.
   */
  readonly submitIntent: (
    commands: readonly RecordedControlCommand[],
    deviceId: number | undefined,
  ) => number
  /** Drop a held intent (its owner unmounted); a no-op when it is not the held one. */
  readonly cancelIntent: (id: number) => void
  /** Id of the intent waiting for the channel, or null. */
  readonly heldIntentId: number | null
  /** Id of the last intent whose commands reached the channel, or null. */
  readonly activeIntentId: number | null
  /** The last intent that could not be delivered, with the reason. */
  readonly intentFailure: IntentFailure | null
  readonly clearIntentFailure: () => void
  /** Host side: the StreamPanel registers how to start its session. */
  readonly registerSessionStarter: (start: () => void) => () => void
  /** Host side: the StreamPanel tells which `<video>` shows the session. */
  readonly registerVideo: (video: () => PresentedVideoLike | null) => () => void
  /** Host side: the StreamPanel reports a session failure (`null` clears it). */
  readonly reportSessionError: (message: string | null) => void
}

const INERT: RecordedPlaybackContextValue = {
  bindControlChannel: null,
  channelOpen: false,
  mode: 'live',
  positionMs: null,
  presentedMs: null,
  send: () => false,
  submitIntent: () => 0,
  cancelIntent: () => {},
  heldIntentId: null,
  activeIntentId: null,
  intentFailure: null,
  clearIntentFailure: () => {},
  registerSessionStarter: () => () => {},
  registerVideo: () => () => {},
  reportSessionError: () => {},
}

const RecordedPlaybackContext = createSharedContext<RecordedPlaybackContextValue>(
  'dominevo:recorded-playback',
  INERT,
)

export function RecordedPlaybackProvider({
  children,
}: {
  readonly children: ReactNode
}): JSX.Element {
  const channelRef = useRef<RTCDataChannel | null>(null)
  const [channelOpen, setChannelOpen] = useState(false)
  const [mode, setMode] = useState<RecordedPlaybackMode>('live')
  const [positionMs, setPositionMs] = useState<number | null>(null)
  const [presentedMs, setPresentedMs] = useState<number | null>(null)
  const videoRef = useRef<(() => PresentedVideoLike | null) | null>(null)
  // The presented-frame clock lives from mount to unmount and is created INSIDE
  // the effect, so a StrictMode remount gets a fresh, live one (a disposed clock
  // never comes back). The video element is read through `videoRef` at each arm.
  const presentedRef = useRef<PresentedPlayhead | null>(null)
  useEffect(() => {
    const clock = new PresentedPlayhead({
      video: () => videoRef.current?.() ?? null,
      onPresented: setPresentedMs,
    })
    presentedRef.current = clock
    return () => {
      clock.dispose()
      if (presentedRef.current === clock) presentedRef.current = null
    }
  }, [])
  const [sessionError, setSessionError] = useState<string | null>(null)
  const t = useUiText()
  const starterRef = useRef<(() => void) | null>(null)
  const channelOpenRef = useRef(false)
  channelOpenRef.current = channelOpen
  const [held, setHeld] = useState<HeldIntent | null>(null)
  const heldRef = useRef(held)
  heldRef.current = held
  const [activeIntentId, setActiveIntentId] = useState<number | null>(null)
  const [intentFailure, setIntentFailure] = useState<IntentFailure | null>(null)
  const nextIntentIdRef = useRef(0)
  const modeRef = useRef(mode)
  modeRef.current = mode

  // Bind (or re-bind on player reconnect) the control channel. The player
  // creates a fresh channel per PeerConnection; the latest one wins. Handlers
  // are (re)attached here so a stale channel's close can't clobber a newer
  // binding (guarded by identity checks).
  const bindControlChannel = useCallback((channel: RTCDataChannel): void => {
    channelRef.current = channel
    const markClosed = (): void => {
      if (channelRef.current !== channel) return
      channelRef.current = null
      setChannelOpen(false)
      // The server session is gone with the connection — position/mode are
      // stale; reset to the live defaults so the timeline falls back cleanly.
      setMode('live')
      setPositionMs(null)
      setPresentedMs(null)
      presentedRef.current?.invalidate()
    }
    channel.onopen = () => {
      if (channelRef.current !== channel) return
      setChannelOpen(true)
      setSessionError(null)
    }
    channel.onclose = markClosed
    channel.onerror = markClosed
    channel.onmessage = (e: MessageEvent) => {
      if (channelRef.current !== channel) return
      const data: unknown = e.data
      if (typeof data !== 'string') return
      const msg = parseRecordedServerMessage(data)
      if (!msg) return
      if (msg.kind === 'position') {
        setPositionMs(msg.epochMs)
        // A position without an RTP stamp names no presented frame: the last one
        // is stale and the caller falls back to the send cursor.
        if (msg.rtpTs === undefined) setPresentedMs(null)
        presentedRef.current?.onPosition(msg)
      } else if (msg.kind === 'state') {
        setMode(msg.state)
        if (msg.state === 'live') {
          setPositionMs(null)
          setPresentedMs(null)
          presentedRef.current?.invalidate()
        }
      }
      // `servedProfile` is the embed's to act on (pin mirror, upgrade veto);
      // this context tracks mode and position only.
    }
    if (channel.readyState === 'open') {
      setChannelOpen(true)
    } else if (channel.readyState === 'closed' || channel.readyState === 'closing') {
      markClosed()
    } else {
      setChannelOpen(false)
    }
  }, [])

  const sendOnChannel = useCallback((cmd: RecordedControlCommand): boolean => {
    const channel = channelRef.current
    if (!channel || channel.readyState !== 'open') return false
    // A pointer move makes the RTP anchor untrue: a frame presented before the
    // hub answers belongs to the OLD pointer. The next `position` re-anchors.
    if (ANCHOR_BREAKING.has(cmd.t)) {
      presentedRef.current?.invalidate()
      setPresentedMs(null)
    }
    channel.send(serializeRecordedCommand(cmd))
    return true
  }, [])

  /**
   * A caller's own command. Any that moves the pointer or leaves recorded
   * playback supersedes an intent still waiting for a channel: the operator has
   * moved on, and replaying the old one on reconnect would undo that. (The
   * delivery of an intent itself goes through `sendOnChannel`.)
   */
  const send = useCallback(
    (cmd: RecordedControlCommand): boolean => {
      if (INTENT_SUPERSEDING.has(cmd.t) && heldRef.current !== null) {
        heldRef.current = null
        setHeld(null)
      }
      return sendOnChannel(cmd)
    },
    [sendOnChannel],
  )

  const failIntent = useCallback(
    (id: number, deviceId: number | undefined, message: string, detail: string): void => {
      console.warn('[recorded-playback] intent dropped', { tags: { deviceId }, meta: { detail } })
      setHeld((cur) => (cur?.id === id ? null : cur))
      setIntentFailure({ id, message })
    },
    [],
  )

  const deliver = useCallback(
    (
      id: number,
      deviceId: number | undefined,
      commands: readonly RecordedControlCommand[],
    ): void => {
      for (const command of commands) {
        if (!sendOnChannel(command)) {
          // The channel died under the send (a reconnect). The intent is not
          // lost: the WHOLE batch is held again — what already went out reached
          // the dead session, so only a full replay rebuilds the state on the
          // next channel — and goes out on its open edge, bounded by the same
          // open timeout as any held intent. Only a channel that never comes
          // back reports a failure.
          console.warn('[recorded-playback] intent carried across a channel close', {
            tags: { deviceId },
            meta: { id, failedOn: command.t },
          })
          channelOpenRef.current = false
          setChannelOpen(false)
          setHeld({ id, deviceId, commands })
          return
        }
      }
      setActiveIntentId(id)
      // A previous failure's mode must not read as this intent's outcome.
      if (modeRef.current === 'error') setMode('loading')
    },
    [sendOnChannel],
  )

  const registerVideo = useCallback((video: () => PresentedVideoLike | null): (() => void) => {
    videoRef.current = video
    return () => {
      if (videoRef.current === video) videoRef.current = null
    }
  }, [])

  const registerSessionStarter = useCallback((start: () => void): (() => void) => {
    starterRef.current = start
    // An intent that arrived before the player mounted starts it now.
    if (heldRef.current !== null && !channelOpenRef.current) {
      setSessionError(null)
      start()
    }
    return () => {
      if (starterRef.current === start) starterRef.current = null
    }
  }, [])

  const submitIntent = useCallback(
    (commands: readonly RecordedControlCommand[], deviceId: number | undefined): number => {
      nextIntentIdRef.current += 1
      const id = nextIntentIdRef.current
      setIntentFailure(null)
      const replaced = heldRef.current
      if (replaced !== null) {
        console.debug('[recorded-playback] held intent superseded', {
          tags: { deviceId },
          meta: { replacedId: replaced.id, byId: id },
        })
      }
      if (channelOpenRef.current) {
        setHeld(null)
        deliver(id, deviceId, commands)
        return id
      }
      // A failure of an earlier attempt must not fail this intent at once.
      setSessionError(null)
      setHeld({ id, deviceId, commands })
      const start = starterRef.current
      if (start !== null) {
        start()
      }
      return id
    },
    [deliver],
  )

  const cancelIntent = useCallback((id: number): void => {
    setHeld((cur) => (cur?.id === id ? null : cur))
  }, [])

  const clearIntentFailure = useCallback((): void => setIntentFailure(null), [])

  // The open edge: deliver what was held.
  useEffect(() => {
    if (!channelOpen || held === null) return
    setHeld(null)
    deliver(held.id, held.deviceId, held.commands)
  }, [channelOpen, held, deliver])

  // The player's own words when the session fails to start.
  useEffect(() => {
    if (held === null || sessionError === null) return
    failIntent(
      held.id,
      held.deviceId,
      t(
        'uiLibrary.recordedCommand.sessionFailed',
        'The live session could not start — {{reason}}',
        {
          reason: sessionError,
        },
      ),
      `session error: ${sessionError}`,
    )
  }, [held, sessionError, failIntent, t])

  // No player ever registered, or a session that neither opens nor errors.
  const heldId = held?.id ?? null
  useEffect(() => {
    if (heldId === null) return undefined
    const stillHeld = (): HeldIntent | null =>
      heldRef.current?.id === heldId ? heldRef.current : null
    const grace = setTimeout(() => {
      const cur = stillHeld()
      if (cur === null || starterRef.current !== null) return
      failIntent(
        cur.id,
        cur.deviceId,
        t(
          'uiLibrary.recordedCommand.noPlayer',
          'There is no live player on this page to play the recording on.',
        ),
        'no player registered to start a session',
      )
    }, PLAYER_GRACE_MS)
    const timeout = setTimeout(() => {
      const cur = stillHeld()
      if (cur === null) return
      failIntent(
        cur.id,
        cur.deviceId,
        t(
          'uiLibrary.recordedCommand.sessionTimeout',
          'The live session did not open in time. Try again.',
        ),
        `session did not open within ${String(SESSION_OPEN_TIMEOUT_MS)} ms`,
      )
    }, SESSION_OPEN_TIMEOUT_MS)
    return () => {
      clearTimeout(grace)
      clearTimeout(timeout)
    }
  }, [heldId, failIntent, t])

  const value = useMemo<RecordedPlaybackContextValue>(
    () => ({
      bindControlChannel,
      channelOpen,
      mode,
      positionMs,
      presentedMs,
      send,
      submitIntent,
      cancelIntent,
      heldIntentId: heldId,
      activeIntentId,
      intentFailure,
      clearIntentFailure,
      registerSessionStarter,
      registerVideo,
      reportSessionError: setSessionError,
    }),
    [
      bindControlChannel,
      channelOpen,
      mode,
      positionMs,
      presentedMs,
      send,
      submitIntent,
      cancelIntent,
      heldId,
      activeIntentId,
      intentFailure,
      clearIntentFailure,
      registerSessionStarter,
      registerVideo,
    ],
  )

  return (
    <RecordedPlaybackContext.Provider value={value}>{children}</RecordedPlaybackContext.Provider>
  )
}

/** @returns the recorded-playback control surface (inert outside a provider). */
export function useRecordedPlayback(): RecordedPlaybackContextValue {
  return useContext(RecordedPlaybackContext)
}
