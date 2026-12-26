/**
 * The REAL centre and the REAL panel behind a camera with one excluded zone, for the specs of the
 * `alarm` zone stage (D1263).
 */
import {
  DeviceType,
  NcRuleInputSchema,
  type ObjectEvent,
  type Zone,
  type ZoneRule,
} from '@dominevo/types'
import { afterEach } from 'vitest'
import { makeFakeDeviceSettings } from '../../__tests__/fake-device-settings.js'
import { type LoggedLine, makeLogRecorder } from '../../__tests__/grouped-harness.js'
import { makeNcRecords, ncTable } from '../../__tests__/support/nc-test-deps.js'
import type { NcSendInput } from '../../dispatcher.js'
import { NotificationCenter } from '../../index.js'
import { resolvePruneWindows } from '../../prune-windows.js'
import { NcAlarmPanelDevice } from '../alarm-panel-device.js'
import { ncAlarmPanelPort } from '../alarm-panel-port.js'
import type { NcAlarmZoneState, NcTrackBox } from '../alarm-zone-gate.js'
import { makePanelContext, TEST_PANEL_ID } from './panel-test-context.js'

export const T0 = Date.UTC(2026, 5, 1, 12, 0, 0)
export const CAM = 101
export const W = 1000
export const H = 1000

/** The left 40 % of the frame. */
export const LEFT: Zone = {
  id: 'z-left',
  name: 'Next door',
  kind: 'polygon',
  color: '#888888',
  polygon: [
    { x: 0, y: 0 },
    { x: 0.4, y: 0 },
    { x: 0.4, y: 1 },
    { x: 0, y: 1 },
  ],
}

export function zoneRule(overrides: Partial<ZoneRule> = {}): ZoneRule {
  return {
    id: 'zr-1',
    name: 'Not next door',
    zoneIds: [LEFT.id],
    mode: 'exclude',
    enabled: true,
    ...overrides,
  }
}

export const INSIDE = { x: 100, y: 300, w: 100, h: 300 }
/** Still over the zone by 30 %: no zone-exit event is ever emitted for it. */
export const HALF_OUT = { x: 370, y: 300, w: 100, h: 300 }
export const OUTSIDE = { x: 700, y: 300, w: 100, h: 300 }

let nextId = 1
export function objectEvent(
  bbox: ObjectEvent['bbox'],
  overrides: Partial<ObjectEvent> = {},
): ObjectEvent {
  nextId += 1
  return {
    id: nextId,
    kind: 'object',
    deviceId: CAM,
    timestamp: T0,
    trackId: 'trk-1',
    className: 'person',
    confidence: 0.8,
    zones: [],
    bbox,
    frameWidth: W,
    frameHeight: H,
    ...overrides,
  }
}

export interface Options {
  readonly state?: (deviceId: number) => NcAlarmZoneState | null
  readonly groupingSec?: number
  /** A drawn zone on the rule that is NOT gated on the alarm. */
  readonly plainZone?: Zone['polygon']
  readonly identitiesExclude?: readonly string[]
  readonly delivery?: 'immediate' | 'track-end'
  readonly cooldownSec?: number
  readonly events?: readonly ObjectEvent[]
  readonly warm?: (deviceIds: readonly number[]) => Promise<void>
  /** More conditions for the alarm rule. */
  readonly conditions?: Record<string, unknown>
}

const centers: NotificationCenter[] = []
const panels: NcAlarmPanelDevice[] = []
afterEach(async () => {
  for (const p of panels.splice(0)) p.stopCountdown()
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

export async function makeHarness(options: Options = {}) {
  const world = makeNcRecords()
  const sends: NcSendInput[] = []
  const recording = makeLogRecorder()
  const { ctx } = makePanelContext({ exitDelaySec: 0, entryDelaySec: 0 }, [])
  const panel = new NcAlarmPanelDevice(ctx)
  panels.push(panel)
  const state = options.state ?? ((): NcAlarmZoneState => ({ zones: [LEFT], rules: [zoneRule()] }))
  const makeCenter = (): NotificationCenter => {
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: recording.logger,
      pruneWindows: async () => resolvePruneWindows({}),
      now: () => T0,
      dispatcher: {
        listTargets: async () => [
          { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
        ],
        send: async (input) => {
          sends.push(input)
          return { success: true }
        },
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'Camera',
        sleep: async () => undefined,
      },
      listObjectEventsSince: async () => options.events ?? [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        { deviceId: TEST_PANEL_ID, type: DeviceType.AlarmPanel, name: 'Alarm', isCamera: false },
        { deviceId: CAM, type: DeviceType.Camera, name: 'Camera', isCamera: true },
      ],
      readDeviceStates: async (ids) =>
        new Map(ids.map((id) => [id, id === TEST_PANEL_ID ? panel.currentState() : 'on'])),
      alarmZoneState: state,
      ...(options.warm !== undefined ? { warmAlarmZoneState: options.warm } : {}),
      recognitionOutlook: () => ({ final: true }),
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 3_600_000,
    })
    centers.push(center)
    return center
  }
  const boot = async (hydrated = true): Promise<NotificationCenter> => {
    const booting = makeCenter()
    await booting.start({ evaluation: true })
    booting.setAlarmPanel(ncAlarmPanelPort(panel))
    panel.setPublishHook((report) => booting.onAlarmPublish(report))
    if (hydrated) await booting.whenHydrated()
    return booting
  }
  const center = await boot()
  const provider = center.buildProvider()
  const caller = { userId: 'admin', isAdmin: true }
  const base = {
    delivery: options.delivery ?? 'immediate',
    targets: [{ targetId: 'tgt-1' }],
    media: { image: 'none' },
    throttle: { cooldownSec: options.cooldownSec ?? 600, scope: 'rule-device' },
  }
  const alarmRule = await provider.createRule({
    caller,
    rule: NcRuleInputSchema.parse({
      ...base,
      name: 'Night person',
      conditions: {
        classes: ['person', 'vehicle'],
        deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night', 'armed_away'] },
        ...options.conditions,
        ...(options.identitiesExclude !== undefined
          ? { identitiesExclude: options.identitiesExclude }
          : {}),
      },
      ...(options.groupingSec !== undefined ? { groupingSec: options.groupingSec } : {}),
    }),
  })
  await provider.createRule({
    caller,
    rule: NcRuleInputSchema.parse({
      ...base,
      name: 'Plain person',
      conditions: {
        classes: ['person', 'vehicle'],
        ...(options.plainZone !== undefined
          ? { customZones: [{ kind: 'polygon', points: options.plainZone }] }
          : {}),
      },
    }),
  })
  await panel.armWith('night')
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i += 1) await center.runDrainTickForTest()
  }
  const rowsOf = (name: string): number =>
    [...(ncTable(world, 'outbox')?.values() ?? [])].filter((row) =>
      JSON.stringify(row).includes(name),
    ).length
  let clock = T0
  /** One processed frame, a second after the previous one unless told otherwise. */
  const box = (
    bbox: ObjectEvent['bbox'] & object,
    trackId = 'trk-1',
    frame: Partial<Pick<NcTrackBox, 'className' | 'zones' | 'hasEvent'>> & {
      readonly at?: number
    } = {},
  ): void => {
    clock += 1_000
    const { at, ...track } = frame
    center.observeTrackBoxes({
      deviceId: CAM,
      timestamp: at ?? clock,
      frameWidth: W,
      frameHeight: H,
      tracks: [{ trackId, bbox, className: 'person', zones: [], hasEvent: false, ...track }],
    })
  }
  const linesOf = (msg: string): LoggedLine[] => recording.lines.filter((l) => l.msg === msg)
  return {
    center,
    panel,
    ruleInput: alarmRule.rule,
    provider,
    settle,
    rowsOf,
    box,
    linesOf,
    boot,
  }
}

export const REFUSED = 'alarm not triggered — the subject is outside the alarm zones'
export const MOVED = 'alarm zones: the subject moved — the alarm rule is judged again'
