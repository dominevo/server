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
  over: boolean
  holdId?: string
  renewal?: ReturnType<typeof setInterval>
}

export interface KeyHandlers {
  readonly down: (role: string) => void
  readonly up: () => void
  readonly tap: (role: string) => void
}

export function useRemoteKeys(
  deviceId: number,
  inert: boolean,
  onResult: (role: string, sent: Sent) => void,
): KeyHandlers {
  const client = useCapClient()
  const report = useRef(onResult)
  report.current = onResult
  const delay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hold = useRef<Hold | null>(null)
  const held = useRef(false)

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
    clearTimeout(delay.current)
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
      held.current = true
      const current: Hold = { over: false }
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
      stop()
      held.current = false
      if (inert || !repeats(role)) return
      delay.current = setTimeout(() => void begin(role), HOLD_DELAY_MS)
    },
    [inert, stop, begin],
  )

  const tap = useCallback(
    (role: string) => {
      // The release of a hold is not one more press.
      if (held.current) {
        held.current = false
        return
      }
      if (inert) return
      void client.mutate('remote', 'sendCommand', { deviceId, role, repeat: 1 }, OPTIONS).then(
        (answer) => {
          const parsed = remoteCapability.methods.sendCommand.output.safeParse(answer)
          if (!parsed.success) return report.current(role, UNKNOWN)
          report.current(role, parsed.data.status === 'refused' ? REFUSED : RAN)
        },
        (error: unknown) => report.current(role, failedSend(error)),
      )
    },
    [inert, client, deviceId],
  )

  useEffect(() => {
    if (inert) stop()
  }, [inert, stop])
  useEffect(() => stop, [stop])

  return { down, up: stop, tap }
}
