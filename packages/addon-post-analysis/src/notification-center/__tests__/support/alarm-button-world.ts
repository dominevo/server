/**
 * A real panel, centre, outbox, button minter and public action route, for a spec that follows an
 * alarm notification from the transition to the tap.
 */

import { makeNcRecords, ncTable } from './nc-test-deps.js'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import {
  type AlarmArmMode,
  DeviceType,
  type IScopedLogger,
  NcRuleInputSchema,
} from '@dominevo/types'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionPlane } from '../../action-plane.js'
import { buildActionUrl } from '../../action-token.js'
import {
  makePanelContext,
  type NcTestLogLine,
  type NcTestPanelCap,
  TEST_PANEL_ID,
} from '../../alarm/__tests__/panel-test-context.js'
import type { NcAlarmOpenDevice } from '../../alarm/alarm-arm-guard.js'
import { NcAlarmPanelDevice } from '../../alarm/alarm-panel-device.js'
import { ncAlarmPanelPort } from '../../alarm/alarm-panel-port.js'
import type { NcSendInput, NcTargetRef } from '../../dispatcher.js'
import { NotificationCenter } from '../../index.js'
import { type NcOutboxEntry, rowToEntry } from '../../outbox.js'
import { resolvePruneWindows } from '../../prune-windows.js'
import { makeFakeDeviceSettings } from '../fake-device-settings.js'

export const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
export const PANEL_ID = TEST_PANEL_ID
export const PORCH = 3243
export const GARAGE = 4001

export const PORCH_OPEN: NcAlarmOpenDevice = {
  deviceId: PORCH,
  name: 'Finestra porch',
  state: 'open',
  controllable: false,
  cap: 'contact',
}
export const GARAGE_OPEN: NcAlarmOpenDevice = {
  deviceId: GARAGE,
  name: 'Garage',
  state: 'open',
  controllable: false,
  cap: 'contact',
}

const TARGETS: readonly NcTargetRef[] = [
  {
    id: 'tgt-phone',
    addonId: 'notifiers',
    name: 'phone',
    kind: 'ntfy',
    enabled: true,
  },
  {
    id: 'tgt-tablet',
    addonId: 'notifiers',
    name: 'tablet',
    kind: 'ntfy',
    enabled: true,
  },
]

export interface AlarmButtonWorld {
  readonly center: NotificationCenter
  readonly panel: NcAlarmPanelDevice
  readonly cap: NcTestPanelCap
  readonly plane: NcActionPlane
  readonly sends: NcSendInput[]
  readonly logs: NcTestLogLine[]
  /** The centre's own logger — spied on by the no-target case. */
  readonly ncLogger: IScopedLogger
  /** What the openings guard answers, per mode. */
  readonly open: Map<AlarmArmMode, NcAlarmOpenDevice[]>
  rows(): NcOutboxEntry[]
}

const centers: NotificationCenter[] = []
const panels: NcAlarmPanelDevice[] = []

/** Stop every panel and centre a spec made; call it after each case. */
export async function closeAlarmButtonWorlds(): Promise<void> {
  for (const p of panels.splice(0)) p.stopCountdown()
  await Promise.all(centers.splice(0).map((c) => c.stop()))
}

/**
 * A real `ServerResponse` that keeps the body instead of writing it to a
 * socket — the handler uses only `writeHead` and `end`. No cast.
 */
class CapturedResponse extends ServerResponse {
  body = ''
  override end(chunk?: unknown): this {
    if (typeof chunk === 'string') this.body = chunk
    return this
  }
}

/** A real `IncomingMessage` for the public action route. */
function actionRequest(path: string): IncomingMessage {
  const req = new IncomingMessage(new Socket())
  req.url = path
  req.method = 'POST'
  return req
}

/** Let the centre's serialized evaluation chain and the outbox writes run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

export async function makeAlarmButtonWorld(
  persisted: Record<string, unknown>,
): Promise<AlarmButtonWorld> {
  const world = makeNcRecords()
  const sends: NcSendInput[] = []
  const logs: NcTestLogLine[] = []
  const open = new Map<AlarmArmMode, NcAlarmOpenDevice[]>()
  const { ctx, cap } = makePanelContext({ ...persisted }, logs)
  const panel = new NcAlarmPanelDevice(ctx)
  panels.push(panel)
  let built: NotificationCenter | null = null
  const ncLogger = makeSilentLogger()
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: ncLogger,
    pruneWindows: async () => resolvePruneWindows({}),
    dispatcher: {
      listTargets: async () => TARGETS,
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
      buildActions: (input) => built?.mintButtons(input) ?? Promise.resolve([]),
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [
      {
        deviceId: PANEL_ID,
        type: DeviceType.AlarmPanel,
        name: 'Allarme',
        isCamera: false,
      },
      {
        deviceId: PORCH,
        type: DeviceType.Sensor,
        name: 'Finestra porch',
        isCamera: false,
      },
      {
        deviceId: GARAGE,
        type: DeviceType.Sensor,
        name: 'Garage',
        isCamera: false,
      },
    ],
    // The cap calls a plain-arm / disarm button makes, landing on the REAL
    // panel's provider — the same seam the addon wires.
    actuate: async ({ cap: capName, method, args }) => {
      if (capName !== 'alarm-panel') return
      const provider = cap()
      if (method === 'disarm') await provider.disarm({ deviceId: PANEL_ID })
      if (method === 'arm') {
        const mode = args['mode']
        if (mode === 'home' || mode === 'away' || mode === 'night') {
          await provider.arm({ deviceId: PANEL_ID, mode })
        }
      }
    },
    mintActionUrl: async ({ id, expMs }) =>
      buildActionUrl({
        baseUrl: BASE,
        routePrefix: ROUTE_PREFIX,
        id,
        secret: SECRET,
        expMs,
      }),
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  built = center
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  center.setAlarmPanel(ncAlarmPanelPort(panel))
  panel.setPublishHook((report) => center.onAlarmPublish(report))
  // A CONTROLLABLE openings read; the announcements are the centre's own.
  const announcer = center.alarmArmGuard()
  panel.setArmGuard({
    openings: async (mode) => ({
      open: [...(open.get(mode) ?? [])],
      unknown: [],
    }),
    secureOnArm: (devices) => announcer.secureOnArm(devices),
    announceRefusal: (input) => announcer.announceRefusal(input),
    announceCheckFailed: (input) => announcer.announceCheckFailed(input),
  })
  const plane = new NcActionPlane({
    registry: center.actionTokenRegistry,
    secret: SECRET,
    logger: makeSilentLogger(),
    run: (grant) => center.runGrantedAction(grant),
  })
  return {
    center,
    panel,
    cap: cap(),
    plane,
    sends,
    logs,
    ncLogger,
    open,
    rows: () =>
      [...(ncTable(world, 'outbox')?.entries() ?? [])]
        .map(([id, data]) => rowToEntry(id, data))
        .filter((entry): entry is NcOutboxEntry => entry !== null)
        .toSorted((a, b) => a.createdAt - b.createdAt),
  }
}

export async function tap(h: AlarmButtonWorld, url: string): Promise<string> {
  const req = actionRequest(url.slice(BASE.length))
  const res = new CapturedResponse(req)
  await h.plane.handler(req, res)
  return res.body
}

export async function makeAlarmRule(
  center: NotificationCenter,
  targetIds: readonly string[],
  kinds: readonly string[],
): Promise<string> {
  const { rule } = await center.buildProvider().createRule({
    caller: { userId: 'admin', isAdmin: true },
    rule: NcRuleInputSchema.parse({
      name: 'Allarme',
      delivery: 'system-event',
      groupWithinSec: 0,
      conditions: { systemEvent: { kinds: [...kinds] } },
      targets: targetIds.map((targetId) => ({ targetId })),
      throttle: { cooldownSec: 0, scope: 'rule' },
    }),
  })
  return rule.id
}
