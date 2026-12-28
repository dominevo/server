/**
 * The rows a schedule produces, at the send gate (planning#1504): a timelapse is one row per
 * camera, a digest is one row for several and says which. A person who stopped a camera gets the
 * rest, and a digest is ended only when it speaks of nothing else.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDispatcher, type NcTargetRef } from '../dispatcher.js'
import { NcMyDeviceStopStore } from '../my-device-stop-store.js'
import { rowStoppedBy, stoppedDevicesOfTarget } from '../my-device-stop-verdict.js'
import type { NcOutboxEnqueueInput, NcOutboxEntry } from '../outbox.js'
import type { SnoozeExemptRule } from '../snooze-exempt.js'
import { buildSummaryOutboxInputs } from '../summary/summary-delivery.js'
import { NcTextCatalog } from '../text-catalog.js'
import { countDetections } from '../timelapse/detection-counts.js'
import { footageCoverage } from '../timelapse/footage-coverage.js'
import { buildTimelapseOutboxInputs } from '../timelapse/timelapse-delivery.js'
import { makeLogRecorder } from './grouped-harness.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const WINDOW = { startMs: 1_000_000, endMs: 2_000_000 }
const TARGETS: readonly NcTargetRef[] = [
  { id: 'alice', addonId: 'n', name: 'a', kind: 'ntfy', enabled: true, ownerUserId: 'alice' },
  { id: 'shared', addonId: 'n', name: 's', kind: 'ntfy', enabled: true },
]

function rowOf(input: NcOutboxEnqueueInput): NcOutboxEntry {
  return {
    ...input,
    id: `${input.ruleId}:${input.recordId}:${input.targetId}:${input.deviceId}`,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 0,
    updatedAt: 0,
  }
}

async function gate(stopped: readonly number[], rule: SnoozeExemptRule | null = null) {
  const stops = new NcMyDeviceStopStore({
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
  })
  for (const deviceId of stopped) await stops.set('alice', deviceId, true)
  const sent: string[] = []
  const dispatcher = new NcDispatcher({
    sleep: async () => {},
    logger: makeSilentLogger(),
    listTargets: async () => TARGETS,
    send: async ({ targetId }) => {
      sent.push(targetId)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Camera',
    now: () => 3_000_000,
    deviceStops: { stops, ruleFor: () => rule, logger: makeSilentLogger() },
  })
  return { dispatcher, sent }
}

function timelapse(deviceId: number, targetId: string): NcOutboxEntry {
  const [row] = buildTimelapseOutboxInputs({
    texts: new NcTextCatalog(),
    ruleId: 'tl-1',
    ruleName: 'Night',
    deviceId,
    deviceName: `Camera ${deviceId}`,
    window: WINDOW,
    targets: [{ targetId }],
    priority: 3,
    coverage: footageCoverage([WINDOW], WINDOW.startMs, WINDOW.endMs),
    artifact: { artifactId: `art_${'V'.repeat(22)}`, mime: 'video/mp4', name: 'a.mp4' },
    exportId: 'exp-1',
    denseRanges: 0,
    detections: countDetections({ tracks: [] }),
    logger: makeSilentLogger(),
    generatedAt: WINDOW.endMs,
  })
  if (row === undefined) throw new Error('no timelapse row')
  return rowOf(row)
}

function digest(coveredDeviceIds: readonly number[] | undefined, targetId = 'alice') {
  const [row] = buildSummaryOutboxInputs({
    texts: new NcTextCatalog(),
    ruleId: 'sum-1',
    ruleName: 'Digest',
    window: WINDOW,
    deviceIds: [7, 8],
    primaryDeviceId: 7,
    ...(coveredDeviceIds === undefined ? {} : { coveredDeviceIds }),
    targets: [{ targetId }],
    priority: 3,
    tileCount: 1,
    cameraCount: 1,
    matchedCount: 1,
    generatedAt: WINDOW.endMs,
  })
  if (row === undefined) throw new Error('no digest row')
  return rowOf(row)
}

describe('a timelapse of a stopped camera', () => {
  it('is not sent to that person; another camera’s, and a shared destination, are', async () => {
    const h = await gate([7])
    expect(await h.dispatcher.deliver(timelapse(7, 'alice'))).toEqual({
      ok: true,
      stoppedByRecipient: true,
    })
    expect(await h.dispatcher.deliver(timelapse(8, 'alice'))).toMatchObject({ delivered: true })
    expect(await h.dispatcher.deliver(timelapse(7, 'shared'))).toMatchObject({ delivered: true })
    expect(h.sent).toEqual(['alice', 'shared'])
  })
})

describe('a digest of several cameras', () => {
  it('is judged on the cameras it speaks for, never on the one it is filed under', async () => {
    const h = await gate([7])
    expect(await h.dispatcher.deliver(digest([8]))).toMatchObject({ delivered: true })
    expect(await h.dispatcher.deliver(digest([7, 8]))).toMatchObject({ delivered: true })
    expect(await h.dispatcher.deliver(digest(undefined))).toMatchObject({ delivered: true })
    expect(await h.dispatcher.deliver(digest([7]))).toEqual({ ok: true, stoppedByRecipient: true })
    expect(await h.dispatcher.deliver(digest([7], 'shared'))).toMatchObject({ delivered: true })
  })
})

describe('a digest for a notifier group', () => {
  it('is built without the cameras EVERY member stopped, and with all when they cannot be read', async () => {
    const stoppedBy: Readonly<Record<string, readonly number[]>> = { alice: [7, 8], bob: [8, 9] }
    const { logger, lines } = makeLogRecorder()
    const ask = (known: boolean, owners: readonly (string | undefined)[]) =>
      stoppedDevicesOfTarget(
        {
          stops: {
            isStopped: (user, id) => stoppedBy[user]?.includes(id) === true,
            isStoppedByAnyone: () => true,
          },
          ruleFor: () => null,
          recipientsOf: async () =>
            known ? { known: true, owners } : { known: false, reason: 'catalog down' },
          logger,
        },
        { ruleId: 'r', targetId: 'g', deviceIds: [7, 8, 9] },
      )
    expect([...(await ask(true, ['alice', 'bob']))]).toEqual([8])
    expect([...(await ask(true, ['alice', undefined]))]).toEqual([])
    expect([...(await ask(true, []))]).toEqual([])
    expect(lines).toEqual([])
    expect([...(await ask(false, []))]).toEqual([])
    expect(lines.map((line) => line.tags)).toEqual([7, 8, 9].map((deviceId) => ({ deviceId })))
  })
})

describe('the exemption', () => {
  it('is the one of the snooze: an alarm rule still notifies, and the line says so', async () => {
    const { logger, lines } = makeLogRecorder()
    const stops = new NcMyDeviceStopStore({
      records: makeNcRecords().records,
      logger: makeSilentLogger(),
    })
    await stops.set('alice', 7, true)
    const ask = (rule: SnoozeExemptRule) =>
      rowStoppedBy({ stops, ruleFor: () => rule, logger }, timelapse(7, 'alice'), 'alice')
    expect([...ask({ conditions: {} })]).toEqual([7])
    expect([...ask({ conditions: { systemEvent: { kinds: ['alarm-triggered'] } } })]).toEqual([])
    // It sets off the alarm through a condition on an armed state.
    const armed: SnoozeExemptRule = {
      conditions: { deviceState: { deviceId: 9, states: ['armed_night'] } },
    }
    expect([...ask(armed)]).toEqual([])
    expect(lines.map((line) => line.tags)).toEqual([{ deviceId: 7 }, { deviceId: 7 }])
  })

  it('a row that announces an intrusion is sent even when its rule is gone', async () => {
    const h = await gate([7])
    const row = timelapse(7, 'alice')
    const intrusion = { ...row, payload: { ...row.payload, alarmIntrusion: { locations: [] } } }
    expect(await h.dispatcher.deliver(intrusion)).toMatchObject({ delivered: true })
  })
})
