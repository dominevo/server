/**
 * The picture of a device event is taken while its notification waits (D1334): the wait ends when
 * the capture ends, and the delivery says how long the event waited and how old its picture was.
 */
import type { MediaFile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NC_STILL_WAIT_MS, NcDispatcher, type NcSendInput } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

const PRESS_AT = 1_790_000_000_000

function entry(): NcOutboxEntry {
  return {
    id: 'r:sensor-1:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 5,
    recordKind: 'device-event',
    recordId: 'sensor-1',
    trackId: 'marker',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: PRESS_AT,
    updatedAt: PRESS_AT,
    payload: {
      ruleName: 'Bell',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      mediaFrame: 'full',
      subject: {
        deviceId: 5,
        trackId: 'marker',
        className: 'doorbell',
        zones: [],
        timestamp: PRESS_AT,
      },
    },
  }
}

interface World {
  readonly dispatcher: NcDispatcher
  readonly sends: NcSendInput[]
  readonly log: ReturnType<typeof makeLogRecorder>
  /** End the capture, with the picture it took. */
  readonly land: (files: readonly MediaFile[], atMs: number) => void
}

function world(): World {
  const sends: NcSendInput[] = []
  const log = makeLogRecorder()
  let now = PRESS_AT + 200
  let files: readonly MediaFile[] = []
  let running = true
  let settle: () => void = () => undefined
  const landing = new Promise<void>((resolve) => {
    settle = resolve
  })
  const dispatcher = new NcDispatcher({
    logger: log.logger,
    listTargets: async () => [
      { id: 't', addonId: 'notifiers', name: 'Phone', kind: 'app', enabled: true },
    ],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => files,
    getDeviceName: async () => 'Entrance',
    now: () => now,
    // The poll's own tick never comes: only the landing can end the wait.
    sleep: () => new Promise(() => undefined),
    stillLanding: () => (running ? landing : undefined),
  })
  return {
    dispatcher,
    sends,
    log,
    land: (taken, atMs) => {
      files = taken
      now = atMs
      running = false
      settle()
    },
  }
}

const frame = (timestamp: number): MediaFile =>
  makeTestMediaFile({
    kind: 'keyFrameSmall',
    base64: Buffer.from('jpeg').toString('base64'),
    sizeBytes: 4,
    timestamp,
  })

describe('a delivery waiting for a picture being taken', () => {
  it('leaves when the picture lands, and says the delay and the age of the picture', async () => {
    const w = world()
    const delivered = w.dispatcher.deliver(entry())
    await new Promise((resolve) => setImmediate(resolve))
    expect(w.sends).toHaveLength(0)

    // Taken before the press: its age counts from when it was TAKEN, not from the press.
    w.land([frame(PRESS_AT - 700)], PRESS_AT + 1_300)
    await delivered

    expect(w.sends[0]?.notification.attachments).toHaveLength(1)
    const line = w.log.entries.find((e) => e.message === 'notification delivered')
    expect(line?.extras?.tags).toEqual({ deviceId: 5 })
    expect(line?.extras?.meta).toMatchObject({ eventToSentMs: 1_300, pictureAgeMs: 2_000 })
  })

  it('leaves at once when the capture ended with nothing: nothing else can land', async () => {
    const w = world()
    const delivered = w.dispatcher.deliver(entry())
    await new Promise((resolve) => setImmediate(resolve))
    w.land([], PRESS_AT + 900)
    await delivered

    expect(900).toBeLessThan(NC_STILL_WAIT_MS)
    expect(w.sends[0]?.notification.attachments ?? []).toHaveLength(0)
    const meta = w.log.entries.find((e) => e.message === 'notification delivered')?.extras?.meta
    expect(meta).toMatchObject({ eventToSentMs: 900 })
    expect(meta).not.toHaveProperty('pictureAgeMs')
  })
})
