/**
 * The `alarm` zone rule stage end to end (D1263), on the REAL centre and the REAL panel: which
 * detections may trigger the alarm, judged on where the subject is NOW.
 *
 * The case that matters most is the walk-out: a track refused inside an excluded zone must
 * still trigger the alarm once it is outside, with no cooldown consumed and nothing marked as
 * already told by the refusal.
 */
import {
  DeviceType,
  NcRuleInputSchema,
  type ObjectEvent,
  type Zone,
  type ZoneRule,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeNcRecords, ncTable } from '../../__tests__/support/nc-test-deps.js'
import { makeFakeDeviceSettings } from '../../__tests__/fake-device-settings.js'
import { type LoggedLine, makeLogRecorder } from '../../__tests__/grouped-harness.js'
import type { NcSendInput } from '../../dispatcher.js'
import { NotificationCenter } from '../../index.js'
import { resolvePruneWindows } from '../../prune-windows.js'
import { NcAlarmPanelDevice } from '../alarm-panel-device.js'
import { ncAlarmPanelPort } from '../alarm-panel-port.js'
import type { NcRuleSubject } from '../../rule-engine.js'
import { NcAlarmZoneGate, type NcAlarmZoneState } from '../alarm-zone-gate.js'
import { makePanelContext, TEST_PANEL_ID } from './panel-test-context.js'

const T0 = Date.UTC(2026, 5, 1, 12, 0, 0)
const CAM = 101
const W = 1000
const H = 1000

/** The left 40 % of the frame. */
const LEFT: Zone = {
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

function zoneRule(overrides: Partial<ZoneRule> = {}): ZoneRule {
  return {
    id: 'zr-1',
    name: 'Not next door',
    zoneIds: [LEFT.id],
    mode: 'exclude',
    enabled: true,
    ...overrides,
  }
}

const INSIDE = { x: 100, y: 300, w: 100, h: 300 }
/** Still over the zone by 30 %: no zone-exit event is ever emitted for it. */
const HALF_OUT = { x: 370, y: 300, w: 100, h: 300 }
const OUTSIDE = { x: 700, y: 300, w: 100, h: 300 }

let nextId = 1
function objectEvent(bbox: ObjectEvent['bbox'], overrides: Partial<ObjectEvent> = {}): ObjectEvent {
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

interface Options {
  readonly state?: () => NcAlarmZoneState | null
  readonly groupingSec?: number
  /** A drawn zone on the rule that is NOT gated on the alarm. */
  readonly plainZone?: Zone['polygon']
  readonly identitiesExclude?: readonly string[]
  readonly delivery?: 'immediate' | 'track-end'
  readonly cooldownSec?: number
  readonly events?: readonly ObjectEvent[]
  readonly warm?: (deviceId: number) => Promise<void>
}

const centers: NotificationCenter[] = []
const panels: NcAlarmPanelDevice[] = []
afterEach(async () => {
  for (const p of panels.splice(0)) p.stopCountdown()
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

async function makeHarness(options: Options = {}) {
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
        new Map(ids.map((id) => [id, id === TEST_PANEL_ID ? 'armed_night' : 'on'])),
      alarmZoneState: state,
      ...(options.warm !== undefined ? { warmAlarmZoneState: options.warm } : {}),
      recognitionOutlook: () => ({ final: true }),
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 3_600_000,
    })
    centers.push(center)
    return center
  }
  const boot = async (): Promise<NotificationCenter> => {
    const booting = makeCenter()
    await booting.start({ evaluation: true })
    booting.setAlarmPanel(ncAlarmPanelPort(panel))
    panel.setPublishHook((report) => booting.onAlarmPublish(report))
    await booting.whenHydrated()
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
        deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night'] },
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
  const box = (bbox: ObjectEvent['bbox'] & object, trackId = 'trk-1'): void =>
    center.observeTrackBoxes({
      deviceId: CAM,
      timestamp: T0 + 1_000,
      frameWidth: W,
      frameHeight: H,
      tracks: [{ trackId, bbox }],
    })
  const linesOf = (msg: string): LoggedLine[] => recording.lines.filter((l) => l.msg === msg)
  return {
    center,
    panel,
    alarmRuleId: alarmRule.rule.id,
    ruleInput: alarmRule.rule,
    provider,
    settle,
    rowsOf,
    box,
    linesOf,
    boot,
  }
}

const REFUSED = 'alarm not triggered — the subject is outside the alarm zones'
const MOVED = 'alarm zones: the subject moved — the alarm rule is judged again'

describe('alarm zones — a refusal', () => {
  it('neither triggers the panel nor sends the alarm rule push; other rules are untouched', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    expect(h.rowsOf('Night person')).toBe(0)
    expect(h.rowsOf('Plain person')).toBe(1)
  })

  it('is logged on the camera with the track, the zone and both rules', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    const [line] = h.linesOf(REFUSED)
    expect(line?.level).toBe('info')
    expect(line?.tags).toEqual({ deviceId: CAM })
    expect(line?.meta).toMatchObject({
      rule: 'Night person',
      trackId: 'trk-1',
      zoneRuleId: 'zr-1',
      zoneRule: 'Not next door',
      mode: 'exclude',
      zones: ['Next door'],
    })
  })

  it('is the reason the rule test gives', async () => {
    const h = await makeHarness({ events: [objectEvent(INSIDE)] })
    const { results } = await h.provider.testRule({
      rule: NcRuleInputSchema.parse(h.ruleInput),
      lookbackMinutes: 60,
    })
    expect(results[0]).toMatchObject({ wouldFire: false, failedCondition: 'alarmZones' })
  })
})

describe('alarm zones — the walk-out', () => {
  it('a later event of the same track, now outside, triggers and pushes', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    // The zones it CROSSED still name the excluded one: only the box counts.
    h.center.onObjectEventPersisted(objectEvent(OUTSIDE, { zones: [LEFT.id] }))
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
    expect(h.rowsOf('Night person')).toBe(1)
  })

  it('triggers with NO further event, as soon as a frame shows the track outside', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(INSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    h.box(HALF_OUT)
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
    expect(h.rowsOf('Night person')).toBe(1)
    // Only the refused rule is judged again.
    expect(h.rowsOf('Plain person')).toBe(1)
    // Once: the next frames say nothing more.
    h.box(OUTSIDE)
    await h.settle()
    expect(h.rowsOf('Night person')).toBe(1)
    expect(h.linesOf(MOVED)).toHaveLength(1)
  })

  it('works for a grouped alarm rule too', async () => {
    const h = await makeHarness({ groupingSec: 20 })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    expect(h.center.groupedOpenWindows()).toHaveLength(0)
    h.box(OUTSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
    expect(h.center.groupedOpenWindows()).toHaveLength(1)
  })

  it('follows a track that was fused into another one', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onTracksFused({ deviceId: CAM, survivorId: 'trk-0', absorbedId: 'trk-1' })
    await h.settle()
    h.box(OUTSIDE, 'trk-0')
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('a subject recognised while it was refused is judged as who it is now', async () => {
    const h = await makeHarness({ identitiesExclude: ['id-known'] })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onTrackLabelChanged({
      deviceId: CAM,
      trackId: 'trk-1',
      change: 'accepted',
      label: {
        label: 'Known',
        identityId: 'id-known',
        labelKind: 'identity',
      },
    })
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
    expect(h.rowsOf('Night person')).toBe(0)
  })

  it('a subject that enters an INCLUDE zone triggers once it is far enough inside', async () => {
    const h = await makeHarness({
      state: () => ({ zones: [LEFT], rules: [zoneRule({ mode: 'include' })] }),
    })
    h.center.onObjectEventPersisted(objectEvent(HALF_OUT))
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    h.box(INSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('a synthetic test event is never judged again by the frames', async () => {
    const h = await makeHarness()
    await h.center.consumeEventAndReport({
      subject: {
        kind: 'object-event',
        recordId: 'test',
        deviceId: CAM,
        timestamp: T0,
        classNames: ['person'],
        zones: [],
        trackId: 'trk-1',
        bbox: { x: 0.1, y: 0.3, w: 0.1, h: 0.3 },
      },
      kind: 'object-event',
      origin: 'synthetic',
      log: () => ({ tags: {}, meta: {} }),
      controls: { runActions: false },
    })
    h.box(OUTSIDE)
    await h.settle()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    expect(h.linesOf(MOVED)).toHaveLength(0)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('the frames judge only the refused rule: no other rule gains a match from them', async () => {
    const right = [
      { x: 0.6, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0.6, y: 1 },
    ]
    const h = await makeHarness({ plainZone: right })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.rowsOf('Night person')).toBe(1)
    expect(h.rowsOf('Plain person')).toBe(0)
  })

  it('without a cooldown to hide it, no rule is told twice', async () => {
    const h = await makeHarness({ cooldownSec: 0 })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.rowsOf('Night person')).toBe(1)
    expect(h.rowsOf('Plain person')).toBe(1)
  })

  it('an event that fires the rule leaves nothing for the frames to judge', async () => {
    const h = await makeHarness({ cooldownSec: 0 })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onObjectEventPersisted(objectEvent(OUTSIDE))
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(0)
    expect(h.rowsOf('Night person')).toBe(1)
  })
})

describe('alarm zones — the overlap and the class', () => {
  it.each([
    ['the default 85 % is not reached', {}, 'triggered'],
    ['the rule asks for 20 %', { bboxInclusionPct: 20 }, 'armed_night'],
    [
      'the rule is for another class',
      { bboxInclusionPct: 20, classFilter: ['vehicle'] },
      'triggered',
    ],
    ['the rule is switched off', { bboxInclusionPct: 20, enabled: false }, 'triggered'],
  ] as const)('%s', async (_name, overrides, expected) => {
    const h = await makeHarness({
      state: () => ({ zones: [LEFT], rules: [zoneRule(overrides)] }),
    })
    h.center.onObjectEventPersisted(objectEvent(HALF_OUT))
    await h.settle()
    expect(h.panel.currentState()).toBe(expected)
  })
})

describe('alarm zones — every doubt lets the alarm go off', () => {
  it.each<[string, () => NcAlarmZoneState | null]>([
    ['the rules are not in memory', () => null],
    [
      'reading them throws',
      () => {
        throw new Error('unreadable')
      },
    ],
    ['the excluded zone was deleted', () => ({ zones: [], rules: [zoneRule()] })],
    [
      'an include rule names only deleted zones',
      () => ({ zones: [LEFT], rules: [zoneRule({ mode: 'include', zoneIds: ['z-gone'] })] }),
    ],
    [
      'the include zone has no area',
      () => ({
        zones: [{ ...LEFT, polygon: LEFT.polygon.slice(0, 2) }],
        rules: [zoneRule({ mode: 'include' })],
      }),
    ],
  ])('%s', async (_name, state) => {
    const h = await makeHarness({ state })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it.each<[string, Partial<ObjectEvent>]>([
    ['no box', { bbox: undefined }],
    ['no frame size', { frameWidth: undefined, frameHeight: undefined }],
    ['an empty box', { bbox: { x: 1, y: 1, w: 0, h: 0 } }],
  ])('the event has %s', async (_name, overrides) => {
    const h = await makeHarness({
      state: () => ({ zones: [LEFT], rules: [zoneRule({ mode: 'include' })] }),
    })
    h.center.onObjectEventPersisted(objectEvent(OUTSIDE, overrides))
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it.each<[string, Partial<NcRuleSubject>, Partial<ZoneRule>]>([
    // The box of a closed track is the union of everywhere it went.
    ['a closed track, which has no current box', { kind: 'track-end' }, {}],
    [
      'a subject with no class, against a rule for some classes',
      { classNames: [] },
      { mode: 'include', classFilter: ['person'] },
    ],
  ])('%s is not judged, and the camera says so', (_name, overrides, zoneRuleOverrides) => {
    const recording = makeLogRecorder()
    const gate = new NcAlarmZoneGate({
      logger: recording.logger,
      now: () => T0,
      state: () => ({ zones: [LEFT], rules: [zoneRule(zoneRuleOverrides)] }),
    })
    const rule = NcRuleInputSchema.parse({
      name: 'Night person',
      delivery: 'immediate',
      targets: [{ targetId: 'tgt-1' }],
      media: { image: 'none' },
      throttle: { cooldownSec: 0, scope: 'rule-device' },
      conditions: { deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night'] } },
    })
    const subject: NcRuleSubject = {
      kind: 'object-event',
      recordId: 'e1',
      deviceId: CAM,
      timestamp: T0,
      classNames: ['person'],
      zones: [],
      trackId: 'trk-1',
      bbox: { x: 0.1, y: 0.3, w: 0.1, h: 0.3 },
      ...overrides,
    }
    expect(gate.judge(rule, subject, { matched: true })).toEqual({ matched: true })
    const warned = recording.lines.filter((l) => l.level === 'warn')
    expect(warned).toHaveLength(1)
    expect(warned[0]?.tags).toEqual({ deviceId: CAM })
  })

  it('a rule that is switched off is not reported as ignored', async () => {
    const h = await makeHarness({
      state: () => ({ zones: [LEFT], rules: [zoneRule({ enabled: false, zoneIds: ['z-gone'] })] }),
    })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    expect(h.linesOf('alarm zone rule ignored — none of its zones exist any more')).toHaveLength(0)
  })

  it('an ignored include rule is a warning on the camera, once', async () => {
    const h = await makeHarness({
      state: () => ({
        zones: [LEFT],
        rules: [zoneRule({ mode: 'include', zoneIds: ['z-gone'] })],
      }),
    })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onObjectEventPersisted(objectEvent(INSIDE, { trackId: 'trk-2' }))
    await h.settle()
    const lines = h.linesOf('alarm zone rule ignored — none of its zones exist any more')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ level: 'warn', tags: { deviceId: CAM } })
  })
})

describe('alarm zones — the boot replay', () => {
  it('reads the zones before it replays, so a refused event does not trigger after a restart', async () => {
    let loaded = false
    const h = await makeHarness({
      state: () => (loaded ? { zones: [LEFT], rules: [zoneRule()] } : null),
      events: [objectEvent(INSIDE, { timestamp: T0 - 1_000 })],
      warm: async (deviceId) => {
        if (deviceId === CAM) loaded = true
      },
    })
    // The first start had no rule yet; this one replays the event against the stored rules.
    loaded = false
    const second = await h.boot()
    await second.runDrainTickForTest()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
  })
})
