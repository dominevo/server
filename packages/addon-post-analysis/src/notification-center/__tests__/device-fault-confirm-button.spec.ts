/**
 * "A device fault notification carries a Confirm button bound to that fault."
 *
 * Chain: an `alert.episode` bus event for a device fault (raised) → intake →
 * outbox → drain → `mintButtons` → what LEAVES the process; the tap goes through
 * the real `NcActionPlane` and ends in the device's `error.acknowledgeFault`.
 *
 * Whether a fault is NEW, and what happens across a restart, is the alert
 * episode's own (D911, D1088, `alert-episodes-center.spec.ts`): this file only
 * proves the button.
 */
import type { ServerResponse } from 'node:http'
import {
  alertEpisodePayload,
  EventCategory,
  NcRuleInputSchema,
  type AcknowledgeFaultResult,
  type Alert,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionPlane } from '../action-plane.js'
import { buildActionUrl } from '../action-token.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
const NOW = Date.now()
const DEVICE_ID = 9

interface AckCall {
  readonly deviceId: number
  readonly faultCode: string
}

interface HarnessOptions {
  readonly owned?: boolean
  readonly outcome?: AcknowledgeFaultResult['outcome']
  readonly wired?: boolean
  /** The codes the device declares acknowledgeable; absent = every code the specs use. */
  readonly acknowledgeable?: readonly string[]
}

const ALL_CODES = ['LOW_BAT', 'A', 'B', 'radio-silent']

const centers: NotificationCenter[] = []

function fakeRes(): { res: ServerResponse; body: () => string } {
  let body = ''
  const res = {
    writeHead: () => undefined,
    end: (chunk: string) => {
      body = chunk
    },
  }
  return { res: res as unknown as ServerResponse, body: () => body }
}

function faultAlert(codes: readonly string[]): Alert {
  return {
    id: `device-error:${String(DEVICE_ID)}`,
    category: 'device.error',
    severity: 'critical',
    title: 'CCU: fault',
    message: 'CCU reports a fault.',
    status: 'active',
    read: false,
    createdAt: NOW - 1000,
    updatedAt: NOW - 1000,
    source: { type: 'device', id: String(DEVICE_ID) },
    metadata: {
      episodeId: `device-error:${String(DEVICE_ID)}@1`,
      faults: codes.map((code) => ({ code, label: `Label ${code}`, severity: 'error' })),
    },
  }
}

function episodeEvent(alert: Alert, phase: 'raised' | 'resolved'): SystemEvent {
  return {
    id: `ep-${phase}-${String(Math.random())}`,
    timestamp: new Date(NOW),
    source: { type: 'addon', id: 'alert-center', nodeId: 'hub' },
    category: EventCategory.AlertEpisode,
    data: { ...alertEpisodePayload(alert, phase, NOW) },
  }
}

async function makeHarness(options: HarnessOptions = {}) {
  const world = makeNcRecords()
  const targets: readonly NcTargetRef[] = [
    {
      id: 'target-1',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'zentik',
      enabled: true,
      ...(options.owned === false ? {} : { ownerUserId: 'alice' }),
    },
  ]
  const sends: NcSendInput[] = []
  const acked: AckCall[] = []
  let built: NotificationCenter | null = null
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => targets,
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
      buildActions: (input) => built?.mintButtons(input) ?? Promise.resolve([]),
      publicUrlBase: async () => BASE,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    readNodeDirectory: async () => ({
      nodes: [{ id: 'hub', name: 'hub', isHub: true, isOnline: true }],
      complete: true,
    }),
    readRunnerStates: { coreBlocks: async () => [], nodeAddons: async () => [] },
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    alertReconcileIntervalMs: 3_600_000,
    mintActionUrl: async ({ id, expMs }) =>
      buildActionUrl({ baseUrl: BASE, routePrefix: ROUTE_PREFIX, id, secret: SECRET, expMs }),
    ...(options.wired === false
      ? {}
      : {
          acknowledgeableFaultCodes: async (): Promise<readonly string[]> =>
            options.acknowledgeable ?? ALL_CODES,
          acknowledgeDeviceFault: async (call: AckCall): Promise<AcknowledgeFaultResult> => {
            acked.push(call)
            return { outcome: options.outcome ?? 'acknowledged' }
          },
        }),
  })
  built = center
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  await center.buildProvider().createRule({
    caller: { userId: 'admin', isAdmin: true },
    rule: NcRuleInputSchema.parse({
      name: 'Faults',
      delivery: 'system-event',
      conditions: {
        systemEvent: { kinds: ['device-attention-required', 'device-attention-resolved'] },
      },
      systemEventDelivery: { mode: 'instant' },
      targets: [{ targetId: 'target-1' }],
      groupWithinSec: 0,
      throttle: { cooldownSec: 0, scope: 'rule-device' },
      snoozeOptions: [],
    }),
  })
  const plane = new NcActionPlane({
    registry: center.actionTokenRegistry,
    secret: SECRET,
    logger: makeSilentLogger(),
    run: (grant) => center.runGrantedAction(grant),
  })
  return { center, sends, acked, plane, rows: () => ncTable(world, 'outbox')?.size ?? 0 }
}
type Harness = Awaited<ReturnType<typeof makeHarness>>

async function deliver(h: Harness, event: SystemEvent): Promise<void> {
  const before = h.sends.length
  const rowsBefore = h.rows()
  h.center.onSystemEvent(event)
  await vi.waitFor(() => {
    expect(h.rows()).toBeGreaterThan(rowsBefore)
  })
  await h.center.drainNow()
  await vi.waitFor(() => {
    expect(h.sends.length).toBeGreaterThan(before)
  })
}

const lastActions = (h: Harness) => h.sends.at(-1)?.notification.actions ?? []

async function tap(h: Harness, url: string): Promise<string> {
  const { res, body } = fakeRes()
  await h.plane.handler({ url: url.slice(BASE.length), method: 'POST' } as never, res)
  return body()
}

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

describe('a device fault notification carries a Confirm button for that fault', () => {
  it('the tap acknowledges exactly the fault and the device the row named, once', async () => {
    const h = await makeHarness()
    await deliver(h, episodeEvent(faultAlert(['LOW_BAT']), 'raised'))
    const button = lastActions(h).find((a) => a.id === 'device-fault-ack:LOW_BAT')
    expect(button?.label).toBe('Confirm')
    expect(button?.mode).toBe('background')

    const answer = await tap(h, button?.url ?? '')
    expect(answer).toContain('Done')
    expect(h.acked).toEqual([{ deviceId: DEVICE_ID, faultCode: 'LOW_BAT' }])
    await tap(h, button?.url ?? '')
    expect(h.acked).toHaveLength(1)
  })

  it('the minted grant freezes the device and the fault code the row named', async () => {
    const h = await makeHarness()
    await deliver(h, episodeEvent(faultAlert(['LOW_BAT']), 'raised'))
    const url = lastActions(h).find((a) => a.id === 'device-fault-ack:LOW_BAT')?.url ?? ''
    const id = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '')
    const claim = h.center.actionTokenRegistry.peek(id)
    if (!claim.ok) throw new Error(`peek failed: ${claim.reason}`)
    expect(claim.grant).toMatchObject({
      kind: 'device-fault-ack',
      deviceId: DEVICE_ID,
      faultCode: 'LOW_BAT',
      actionId: 'device-fault-ack:LOW_BAT',
      targetId: 'target-1',
    })
  })

  it('several faults get one button each, every one bound to its own code', async () => {
    const h = await makeHarness()
    await deliver(h, episodeEvent(faultAlert(['A', 'B']), 'raised'))
    const buttons = lastActions(h).filter((a) => a.id.startsWith('device-fault-ack:'))
    expect(buttons.map((b) => b.label)).toEqual(['Confirm A', 'Confirm B'])
    await tap(h, buttons[1]?.url ?? '')
    expect(h.acked).toEqual([{ deviceId: DEVICE_ID, faultCode: 'B' }])
  })

  it('a device that cannot confirm the fault says so instead of looking done', async () => {
    const h = await makeHarness({ outcome: 'unsupported' })
    await deliver(h, episodeEvent(faultAlert(['radio-silent']), 'raised'))
    const button = lastActions(h).find((a) => a.id.startsWith('device-fault-ack:'))
    const answer = await tap(h, button?.url ?? '')
    expect(answer).not.toContain('Done')
    expect(answer).toContain('cannot be confirmed')
  })
})

describe('where the Confirm button is not offered', () => {
  it('a destination nobody owns gets none', async () => {
    const h = await makeHarness({ owned: false })
    await deliver(h, episodeEvent(faultAlert(['LOW_BAT']), 'raised'))
    expect(lastActions(h).some((a) => a.id.startsWith('device-fault-ack:'))).toBe(false)
  })

  it('a fault the device cannot acknowledge gets none; the others keep theirs', async () => {
    const h = await makeHarness({ acknowledgeable: ['A'] })
    await deliver(h, episodeEvent(faultAlert(['radio-silent', 'A']), 'raised'))
    const ids = lastActions(h)
      .filter((a) => a.id.startsWith('device-fault-ack:'))
      .map((a) => a.id)
    expect(ids).toEqual(['device-fault-ack:A'])
  })

  it('a device that can acknowledge nothing gets no Confirm button at all', async () => {
    const h = await makeHarness({ acknowledgeable: [] })
    await deliver(h, episodeEvent(faultAlert(['radio-silent']), 'raised'))
    expect(lastActions(h).some((a) => a.id.startsWith('device-fault-ack:'))).toBe(false)
  })

  it('a node with no acknowledger wired gets none', async () => {
    const h = await makeHarness({ wired: false })
    await deliver(h, episodeEvent(faultAlert(['LOW_BAT']), 'raised'))
    expect(lastActions(h).some((a) => a.id.startsWith('device-fault-ack:'))).toBe(false)
  })

  it('the resolution has nothing left to confirm', async () => {
    const h = await makeHarness()
    const alert = faultAlert(['LOW_BAT'])
    await deliver(h, episodeEvent(alert, 'raised'))
    await deliver(h, episodeEvent({ ...alert, status: 'completed' }, 'resolved'))
    expect(lastActions(h).some((a) => a.id.startsWith('device-fault-ack:'))).toBe(false)
  })
})
