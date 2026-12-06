/**
 * The climate window event (planning#975): a climate that keeps running while a
 * linked window stays open is announced as the `climate-window-open` kind of the
 * device-events family, so a DEVICE notification rule can pick it, and its
 * notification offers one "Spegni" button that runs the vocabulary action
 * `climate.off` (D983) on the event's own device through the D47 token plane.
 */
import type { ServerResponse } from 'node:http'
import {
  DeviceType,
  EventCategory,
  NcRuleInputSchema,
  NC_SYSTEM_EVENT_FAMILY,
  systemEventFamilyProblems,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionPlane } from '../action-plane.js'
import { buildActionUrl } from '../action-token.js'
import type { NcDeviceLookup } from '../device-directory.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { incomingFromSystemEvent } from '../event-intake.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
const CLIMATE_ID = 321

const CLIMATE: NcDeviceLookup = (deviceId: number) => ({
  deviceId,
  type: DeviceType.Climate,
  name: 'Soggiorno',
  isCamera: false,
})

const windowEvent = (): SystemEvent => ({
  id: `ev-${String(Math.random())}`,
  timestamp: new Date(1_000),
  source: { type: 'device', id: CLIMATE_ID },
  category: EventCategory.ClimateWindowOpenWhileRunning,
  data: { deviceId: CLIMATE_ID, openContactIds: [7], openSinceMs: 1_000, minutes: 10 },
})

describe('climate window event is selectable in a device rule', () => {
  it('the kind belongs to the device-events family and a rule on it is accepted', () => {
    expect(NC_SYSTEM_EVENT_FAMILY['climate-window-open']).toBe('device-events')
    expect(
      systemEventFamilyProblems({ kinds: ['climate-window-open'], deviceIds: [CLIMATE_ID] }),
    ).toEqual([])
    const rule = NcRuleInputSchema.parse({
      name: 'Window left open',
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: ['climate-window-open'] } },
      targets: [{ targetId: 'target-1' }],
    })
    expect(rule.conditions.systemEvent?.kinds).toEqual(['climate-window-open'])
  })

  it('the bus event reaches the rule engine as that kind, on the climate device', () => {
    const incoming = incomingFromSystemEvent(windowEvent(), CLIMATE)
    expect(incoming?.subject.systemEvent?.kind).toBe('climate-window-open')
    expect(incoming?.subject.systemEvent?.deviceId).toBe(CLIMATE_ID)
  })
})

interface ClimateCall {
  readonly deviceId: number
  readonly cap: string
  readonly method: string
  readonly args: Readonly<Record<string, unknown>>
}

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

async function makeHarness(options: { readonly owned?: boolean } = {}) {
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
  const actuated: ClimateCall[] = []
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
    actuate: async (call) => {
      actuated.push({
        deviceId: call.deviceId,
        cap: call.cap,
        method: call.method,
        args: call.args,
      })
    },
  })
  built = center
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  await center.buildProvider().createRule({
    caller: { userId: 'admin', isAdmin: true },
    rule: NcRuleInputSchema.parse({
      name: 'Window left open',
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: ['climate-window-open'] } },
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
  return { center, sends, actuated, plane, rows: () => ncTable(world, 'outbox')?.size ?? 0 }
}
type Harness = Awaited<ReturnType<typeof makeHarness>>

async function deliver(h: Harness, event: SystemEvent): Promise<void> {
  const rowsBefore = h.rows()
  h.center.onSystemEvent(event)
  await vi.waitFor(() => {
    expect(h.rows()).toBeGreaterThan(rowsBefore)
  })
  await h.center.drainNow()
  await vi.waitFor(() => {
    expect(h.sends.length).toBeGreaterThan(0)
  })
}

const lastActions = (h: Harness) => h.sends.at(-1)?.notification.actions ?? []

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

describe('the Spegni button dispatches climate.off on the event device', () => {
  it('one tap runs setMode off on the climate that raised the event, once', async () => {
    const h = await makeHarness()
    await deliver(h, windowEvent())
    const buttons = lastActions(h)
    expect(buttons.map((b) => b.label)).toEqual(['Turn off'])
    const button = buttons[0]
    expect(button?.mode).toBe('background')

    const { res, body } = fakeRes()
    const url = (button?.url ?? '').slice(BASE.length)
    await h.plane.handler({ url, method: 'POST' } as never, res)
    expect(body()).toContain('Done')
    expect(h.actuated).toEqual([
      { deviceId: CLIMATE_ID, cap: 'climate-control', method: 'setMode', args: { mode: 'off' } },
    ])
    const again = fakeRes()
    await h.plane.handler({ url, method: 'POST' } as never, again.res)
    expect(h.actuated).toHaveLength(1)
  })

  it('a destination nobody owns gets no button', async () => {
    const h = await makeHarness({ owned: false })
    await deliver(h, windowEvent())
    expect(lastActions(h)).toEqual([])
  })
})
