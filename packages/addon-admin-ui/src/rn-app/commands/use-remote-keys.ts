/**
 * The keys of a remote-style tile. A tap sends its key once. A key held that repeats is held by the
 * hub, on a lease this renews: the hold ends when the finger lifts or slides off, when the tile may
 * not send any more, and when the tile goes.
 */
import { remoteCapability } from '@dominevo/types'
import { logger, useCapClient } from '@dominevo/viewer-kit'
import { useCallback, useEffect, useRef } from 'react'
import { repeats } from '../map/quick-keys'
import { COMMAND_DEADLINE_MS, failedSend, type Sent } from './send'

/** A press held this long is a hold. */
const HOLD_DELAY_MS = 400
/** Renewed this many times within its lease. */
const RENEWALS_PER_LEASE = 3

const RAN: Sent = { kind: 'ran', tile: null, pending: false }
const REFUSED: Sent = { kind: 'refused', reason: 'refused.unavailable' }
const UNKNOWN: Sent = { kind: 'unknown' }

const OPTIONS = { deadlineMs: COMMAND_DEADLINE_MS }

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
}

export interface KeyLimits {
  /** Nothing leaves: the values are old, the device is away or something lies over the page. */
  readonly inert: boolean
  /** A key whose last press has no known end: it is not pressed again. */
  readonly withheld?: string | undefined
}

export function useRemoteKeys(
  deviceId: number,
  { inert, withheld }: KeyLimits,
  onResult: (role: string, sent: Sent) => void,
): KeyHandlers {
  const client = useCapClient()
  const report = useRef(onResult)
  report.current = onResult
  const waiting = useRef<Waiting | null>(null)
  const hold = useRef<Hold | null>(null)
  /** The keys whose lift ends a hold, and is not one more press. */
  const held = useRef(new Set<string>())

  const release = useCallback(
    (holdId: string) => {
      // A stop that is lost costs nothing: the lease ends the hold.
      void client.mutate('remote', 'holdStop', { holdId }, OPTIONS).catch(() => {
        logger.info('dashboards', 'a hold was left to its lease', { tags: { deviceId } })
      })
    },
    [client, deviceId],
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
        const answer = await client.mutate('remote', 'holdRenew', { holdId }, OPTIONS)
        const parsed = remoteCapability.methods.holdRenew.output.safeParse(answer)
        if (current.over || (parsed.success && parsed.data.active)) return
        // The hub ended it while the key was still down.
        stop()
        report.current(role, REFUSED)
      } catch (error) {
        if (current.over) return
        stop()
        report.current(role, failedSend(error))
      }
    },
    [client, stop],
  )

  const begin = useCallback(
    async (role: string) => {
      held.current.add(role)
      const current: Hold = { role, over: false }
      hold.current = current
      try {
        const answer = await client.mutate('remote', 'holdStart', { deviceId, role }, OPTIONS)
        const parsed = remoteCapability.methods.holdStart.output.safeParse(answer)
        if (!parsed.success) return report.current(role, UNKNOWN)
        if (parsed.data.status === 'refused') return report.current(role, REFUSED)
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
        report.current(role, failedSend(error))
      }
    },
    [client, deviceId, release, renew],
  )

  const down = useCallback(
    (role: string) => {
      // One key is held at a time: the hub ends the one before.
      stop()
      held.current.delete(role)
      if (inert || !repeats(role)) return
      waiting.current = { role, timer: setTimeout(() => void begin(role), HOLD_DELAY_MS) }
    },
    [inert, stop, begin],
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
      const why = inert
        ? 'the tile may not send now'
        : role === withheld
          ? 'its last press has no known end'
          : null
      if (why !== null) {
        logger.info('dashboards', `a remote key was not sent: ${why}`, {
          tags: { deviceId },
          role,
        })
        return
      }
      void client.mutate('remote', 'sendCommand', { deviceId, role, repeat: 1 }, OPTIONS).then(
        (answer) => {
          const parsed = remoteCapability.methods.sendCommand.output.safeParse(answer)
          if (!parsed.success) return report.current(role, UNKNOWN)
          report.current(role, parsed.data.status === 'refused' ? REFUSED : RAN)
        },
        (error: unknown) => report.current(role, failedSend(error)),
      )
    },
    [inert, withheld, client, deviceId],
  )

  useEffect(() => {
    if (inert) stop()
  }, [inert, stop])
  useEffect(() => stop, [stop])

  return { down, up, tap }
}
