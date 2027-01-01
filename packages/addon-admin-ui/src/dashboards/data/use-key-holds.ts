/**
 * The keys of a remote drawn on a tile. A tap sends its key once. A key held that repeats is held by
 * the hub, on a lease this renews: the hold ends when the finger lifts or slides off, when the tile
 * may not send any more, and when the tile goes. The phone and the web page reach the hub their own
 * way: `KeyTransport`.
 */
import { remoteCapability } from '@dominevo/types'
import { useCallback, useEffect, useRef } from 'react'
import { type KeyRests, repeats, rests } from '../model/quick-keys'

/** A press held this long is a hold. */
const HOLD_DELAY_MS = 400
/** Renewed this many times within its lease. */
const RENEWALS_PER_LEASE = 3

/** How one press ended. */
export type KeyOutcome =
  | { readonly kind: 'ran' }
  /** The hub said no; `reason` is its word for why. */
  | { readonly kind: 'refused'; readonly reason?: string; readonly detail?: string }
  /** The answer could not be read: it may have run. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'failed'; readonly error: unknown }

/** The calls of the `remote` capability, as the app that sends makes them. */
export interface KeyTransport {
  readonly send: (role: string) => Promise<unknown>
  readonly holdStart: (role: string) => Promise<unknown>
  readonly holdRenew: (holdId: string) => Promise<unknown>
  readonly holdStop: (holdId: string) => Promise<unknown>
  /** What is written down of a press that did nothing, with the key where there is one. */
  readonly note: (message: string, role?: string) => void
}

interface Hold {
  readonly role: string
  over: boolean
  holdId?: string
  renewal?: ReturnType<typeof setInterval>
}

interface Waiting {
  readonly role: string
  readonly timer: ReturnType<typeof setTimeout>
}

export interface KeyHandlers {
  readonly down: (role: string) => void
  /** The finger left `role`: what another key holds meanwhile goes on. */
  readonly up: (role: string) => void
  readonly tap: (role: string) => void
  /** Whatever is held ends: the person is not at the key any more. */
  readonly release: () => void
}

/** `inert`: nothing leaves, the values are old, the hub is away or something lies over the page. */
export interface KeyLimits extends KeyRests {
  /** A key whose last press has no known end: it is not pressed again. */
  readonly withheld?: string | undefined
}

const RAN: KeyOutcome = { kind: 'ran' }
const UNKNOWN: KeyOutcome = { kind: 'unknown' }

/** `transport` must stay the same object between renders: a new one ends what is held. */
export function useKeyHolds(
  transport: KeyTransport,
  limits: KeyLimits,
  onResult: (role: string, outcome: KeyOutcome) => void,
): KeyHandlers {
  const { inert, only, withheld } = limits
  const resting = (role: string): boolean => rests({ inert, only }, role)
  const report = useRef(onResult)
  report.current = onResult
  const waiting = useRef<Waiting | null>(null)
  const hold = useRef<Hold | null>(null)
  /** The keys whose lift ends a hold, and is not one more press. */
  const held = useRef(new Set<string>())

  const release = useCallback(
    (holdId: string) => {
      // A stop that is lost costs nothing: the lease ends the hold.
      void transport.holdStop(holdId).catch(() => {
        transport.note('a hold was left to its lease')
      })
    },
    [transport],
  )

  const stop = useCallback(() => {
    clearTimeout(waiting.current?.timer)
    waiting.current = null
    const current = hold.current
    hold.current = null
    if (!current) return
    current.over = true
    clearInterval(current.renewal)
    if (current.holdId !== undefined) release(current.holdId)
  }, [release])

  const renew = useCallback(
    async (current: Hold, holdId: string, role: string) => {
      try {
        const answer = await transport.holdRenew(holdId)
        const parsed = remoteCapability.methods.holdRenew.output.safeParse(answer)
        if (current.over || (parsed.success && parsed.data.active)) return
        // The hub ended it while the key was still down.
        stop()
        report.current(role, { kind: 'refused' })
      } catch (error) {
        if (current.over) return
        stop()
        report.current(role, { kind: 'failed', error })
      }
    },
    [transport, stop],
  )

  const begin = useCallback(
    async (role: string) => {
      held.current.add(role)
      const current: Hold = { role, over: false }
      hold.current = current
      try {
        const answer = await transport.holdStart(role)
        const parsed = remoteCapability.methods.holdStart.output.safeParse(answer)
        if (!parsed.success) return report.current(role, UNKNOWN)
        if (parsed.data.status === 'refused') return report.current(role, { kind: 'refused' })
        const { holdId, leaseMs } = parsed.data
        // The finger left while the hub was answering.
        if (current.over) return release(holdId)
        current.holdId = holdId
        current.renewal = setInterval(
          () => void renew(current, holdId, role),
          leaseMs / RENEWALS_PER_LEASE,
        )
        report.current(role, RAN)
      } catch (error) {
        report.current(role, { kind: 'failed', error })
      }
    },
    [transport, release, renew],
  )

  const down = useCallback(
    (role: string) => {
      // One key is held at a time: the hub ends the one before.
      stop()
      held.current.delete(role)
      if (resting(role) || !repeats(role)) return
      waiting.current = { role, timer: setTimeout(() => void begin(role), HOLD_DELAY_MS) }
    },
    [inert, only, stop, begin],
  )

  const up = useCallback(
    (role: string) => {
      if (waiting.current?.role === role || hold.current?.role === role) stop()
    },
    [stop],
  )

  const tap = useCallback(
    (role: string) => {
      // The release of a hold is not one more press.
      if (held.current.delete(role)) return
      const why = resting(role)
        ? 'the tile may not send now'
        : role === withheld
          ? 'its last press has no known end'
          : null
      if (why !== null) {
        transport.note(`a remote key was not sent: ${why}`, role)
        return
      }
      void transport.send(role).then(
        (answer) => {
          const parsed = remoteCapability.methods.sendCommand.output.safeParse(answer)
          if (!parsed.success) return report.current(role, UNKNOWN)
          const result = parsed.data
          if (result.status !== 'refused') return report.current(role, RAN)
          report.current(role, {
            kind: 'refused',
            reason: result.reason,
            ...(result.detail !== undefined && { detail: result.detail }),
          })
        },
        (error: unknown) => report.current(role, { kind: 'failed', error }),
      )
    },
    [inert, only, withheld, transport],
  )

  useEffect(() => {
    // The one key left live never repeats: whatever is held is of a key that rests now.
    if (inert || only !== undefined) stop()
  }, [inert, only, stop])
  useEffect(() => stop, [stop])

  return { down, up, tap, release: stop }
}
