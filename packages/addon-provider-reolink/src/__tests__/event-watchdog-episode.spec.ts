/**
 * The event watchdog re-subscribes a silent camera every idle window. A camera that stays
 * quiet is ONE episode in the log: a warning when it starts (with the device tag), debug for
 * the re-subscribes inside it, one info line when an event ends it.
 */
import { EPISODE_RENOTIFY_MS } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { createMotionSensorTracker } from '../motion-sensor-source.js'
import { ReolinkCamera } from '../reolink-camera.js'

function makeSubject() {
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }
  const subject = {
    id: 102,
    api: { client: { isSocketConnected: () => true, loggedIn: true } },
    lastEventAt: 0,
    watchdogStartedAt: 0,
    consecutiveWatchdogResubscribes: 0,
    consecutiveStaleHealthChecks: 0,
    nextEventHealthCheckAt: 0,
    resubscribeSimpleEvents: vi.fn(async () => undefined),
    // What handleSimpleEvent reads on a motion push (a standalone camera, no lens group).
    motionSensors: createMotionSensorTracker(),
    markPassiveContact: vi.fn(),
    routeEventToMotionLens: () => false,
    config: { get: (_key: string): unknown => undefined },
    baichuanWebhookSupportedCached: false,
    runtimeState: { patchCapState: vi.fn(async () => undefined), getCapState: vi.fn(() => undefined) },
    noteNativeDetectionSuppressed: vi.fn(),
    eventSource: () => ({ type: 'device', id: 102, addonId: 'provider-reolink', deviceId: 102 }),
    reportWakeSignal: vi.fn(async () => undefined),
    ctx: { logger, eventBus: { emit: vi.fn() } },
  }
  return { subject, logger }
}

describe('Reolink event watchdog log', () => {
  it('warns once per idle episode, debugs the repeats, says info when events return', async () => {
    const { subject, logger } = makeSubject()
    // The watchdog restarts its idle window after a re-subscribe; age it again per tick.
    const run = (): Promise<void> => {
      subject.watchdogStartedAt = 0
      return ReolinkCamera.prototype['runEventWatchdog'].call(subject)
    }
    await run()
    await run()
    await run()
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0]?.[1]).toMatchObject({ tags: { deviceId: 102 } })
    expect(logger.debug).toHaveBeenCalledTimes(2)
    expect(subject.resubscribeSimpleEvents).toHaveBeenCalledTimes(3)

    ReolinkCamera.prototype.handleSimpleEvent.call(subject, {
      type: 'motion',
      channel: 0,
      timestamp: 5,
    })
    expect(logger.info.mock.calls.filter((c) => c[0].includes('flowing again'))).toHaveLength(1)
    expect(
      logger.info.mock.calls.find((c) => c[0].includes('flowing again'))?.[1],
    ).toMatchObject({ tags: { deviceId: 102 } })
    ReolinkCamera.prototype.handleSimpleEvent.call(subject, {
      type: 'motion',
      channel: 0,
      timestamp: 5,
    })
    expect(logger.info.mock.calls.filter((c) => c[0].includes('flowing again'))).toHaveLength(1)
  })

  it('says a silent camera again after the renotify interval, with the repeat count', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(1_000_000_000_000))
      const { subject, logger } = makeSubject()
      const run = (): Promise<void> => {
        subject.watchdogStartedAt = 0
        return ReolinkCamera.prototype['runEventWatchdog'].call(subject)
      }
      await run()
      vi.setSystemTime(Date.now() + EPISODE_RENOTIFY_MS - 1)
      await run()
      expect(logger.warn).toHaveBeenCalledTimes(1)
      vi.setSystemTime(Date.now() + 1)
      await run()
      expect(logger.warn).toHaveBeenCalledTimes(2)
      expect(logger.warn.mock.calls[1]?.[1]).toMatchObject({
        tags: { deviceId: 102 },
        meta: { resubscribes: 3 },
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

