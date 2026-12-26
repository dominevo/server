/**
 * The `alarm` zone rule stage end to end (D1263), on the REAL centre and the REAL panel: which
 * detections may trigger the alarm, judged on where the subject is NOW.
 *
 * The case that matters most is the walk-out: a track refused inside an excluded zone must
 * still trigger the alarm once it is outside, with no cooldown consumed and nothing marked as
 * already told by the refusal.
 */
import { NcRuleInputSchema, type ObjectEvent, type Zone, type ZoneRule } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeLogRecorder, track } from '../../__tests__/grouped-harness.js'
import type { NcRuleSubject } from '../../rule-engine.js'
import { NcAlarmZoneGate, type NcAlarmZoneState } from '../alarm-zone-gate.js'
import {
  CAM,
  HALF_OUT,
  INSIDE,
  LEFT,
  MOVED,
  makeHarness,
  OUTSIDE,
  objectEvent,
  REFUSED,
  T0,
  zoneRule,
} from './alarm-zone-harness.js'
import { TEST_PANEL_ID } from './panel-test-context.js'

const IGNORED_EXCLUDE = 'alarm zone rule ignored — none of its zones exist any more'
const IGNORED_INCLUDE =
  'alarm include rules not applied — one names a zone that does not exist, the alarm may go off'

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
    // Its own box is the union of everywhere it went, which is not where it was.
    ['a closed track no frame ever showed', { kind: 'track-end' }, {}],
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
      rejudge: async () => undefined,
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
    expect(h.linesOf(IGNORED_EXCLUDE)).toHaveLength(0)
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
    const lines = h.linesOf(IGNORED_INCLUDE)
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
      warm: async (deviceIds) => {
        if (deviceIds.includes(CAM)) loaded = true
      },
    })
    // The first start had no rule yet; this one replays the event against the stored rules.
    loaded = false
    const second = await h.boot()
    await second.runDrainTickForTest()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('reads only the cameras an alarm rule covers, in one call, and only when not known', async () => {
    const OTHER = 102
    const KNOWN = 103
    const warm = vi.fn(async () => undefined)
    const h = await makeHarness({
      state: (id) => (id === KNOWN ? { zones: [], rules: [] } : null),
      conditions: { devices: [CAM, KNOWN] },
      events: [CAM, OTHER, KNOWN].map((deviceId) =>
        objectEvent(INSIDE, { deviceId, timestamp: T0 - 1_000 }),
      ),
      warm,
    })
    await h.boot()
    await vi.waitFor(() => expect(warm).toHaveBeenCalled())
    expect(warm.mock.calls).toEqual([[[CAM]]])
  })

  it('a camera with no alarm zones triggers at once while the read of another one hangs', async () => {
    const OTHER = 102
    const warm = vi.fn(() => new Promise<void>(() => undefined))
    const h = await makeHarness({
      state: (id) => (id === CAM ? { zones: [], rules: [] } : null),
      events: [objectEvent(INSIDE, { deviceId: OTHER, timestamp: T0 - 1_000 })],
      warm,
    })
    const second = await h.boot(false)
    await vi.waitFor(() => expect(warm).toHaveBeenCalledWith([OTHER]))
    second.onObjectEventPersisted(objectEvent(INSIDE))
    await vi.waitFor(() => expect(h.panel.currentState()).toBe('triggered'), { timeout: 1_000 })
  })
})

describe('alarm zones — out of view', () => {
  const left = (): ObjectEvent => objectEvent(undefined, { state: 'left' })

  it('a `left` event is judged on the last box the frames observed', async () => {
    const h = await makeHarness()
    h.box(INSIDE)
    h.center.onObjectEventPersisted(left())
    await h.settle()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('a `left` event after the subject was last seen outside triggers', async () => {
    const h = await makeHarness()
    h.box(INSIDE)
    h.box(OUTSIDE)
    h.center.onObjectEventPersisted(left())
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('the rule test judges a past `left` event the same way', async () => {
    const h = await makeHarness({
      events: [
        objectEvent(INSIDE, { timestamp: T0 - 2_000 }),
        { ...left(), timestamp: T0 - 1_000 },
      ],
    })
    const { results } = await h.provider.testRule({
      rule: NcRuleInputSchema.parse(h.ruleInput),
      lookbackMinutes: 60,
    })
    expect(results.map((r) => r.failedCondition)).toEqual(['alarmZones', 'alarmZones'])
  })

  it('a rule delivered at track end is refused when no frame showed the track outside', async () => {
    const h = await makeHarness({ delivery: 'track-end' })
    h.box(INSIDE)
    h.center.onTrackClosed(track({ deviceId: CAM, trackId: 'trk-1' }), [])
    await h.settle()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('and triggers when one did, even if the track ended back inside the excluded zone', async () => {
    const h = await makeHarness({ delivery: 'track-end' })
    h.box(OUTSIDE)
    h.box(INSIDE)
    h.center.onTrackClosed(track({ deviceId: CAM, trackId: 'trk-1' }), [])
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })
})

describe('alarm zones — a refused match is held until it is over', () => {
  it('survives a rule condition that fails while the panel is arming another mode', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    await h.panel.applySettings({ exitDelaySec: 30 })
    await h.panel.armWith('away')
    expect(h.panel.currentState()).toBe('arming')
    h.box(HALF_OUT)
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(1)
    await h.panel.applySettings({ exitDelaySec: 0 })
    await h.panel.armWith('night')
    expect(h.panel.currentState()).toBe('armed_night')
    h.box(HALF_OUT)
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
    expect(h.rowsOf('Night person')).toBe(1)
    expect(h.linesOf(MOVED)).toHaveLength(1)
  })

  it('survives a wrong identity that is withdrawn later', async () => {
    const h = await makeHarness({ identitiesExclude: ['id-known'] })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onTrackLabelChanged({
      deviceId: CAM,
      trackId: 'trk-1',
      change: 'accepted',
      label: { label: 'Known', identityId: 'id-known', labelKind: 'identity' },
    })
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    h.center.onTrackLabelChanged({
      deviceId: CAM,
      trackId: 'trk-1',
      change: 'cleared',
      label: {},
    })
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('is asked at once after a wrong identity is withdrawn, however short the exit is', async () => {
    const h = await makeHarness({ identitiesExclude: ['id-known'] })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onTrackLabelChanged({
      deviceId: CAM,
      trackId: 'trk-1',
      change: 'accepted',
      label: { label: 'Known', identityId: 'id-known', labelKind: 'identity' },
    })
    await h.settle()
    h.box(OUTSIDE, 'trk-1', { at: T0 + 1_000 })
    await h.settle()
    h.center.onTrackLabelChanged({ deviceId: CAM, trackId: 'trk-1', change: 'cleared', label: {} })
    await h.settle()
    h.box(OUTSIDE, 'trk-1', { at: T0 + 1_500 })
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('asks a rule that refuses it at most once a second', async () => {
    const h = await makeHarness({ conditions: { zones: { ids: ['z-other'], match: 'any' } } })
    const spy = vi.spyOn(h.center, 'consumeEventAndReport')
    h.center.onObjectEventPersisted(objectEvent(INSIDE, { zones: ['z-other'] }))
    await h.settle()
    for (const at of [1_000, 1_200, 1_900, 2_000]) {
      h.box(OUTSIDE, 'trk-1', { at: T0 + at })
      await h.settle()
    }
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('ends when the panel is disarmed: re-arming does not bring the old watch back', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    await h.panel.disarm()
    await h.panel.armWith('night')
    h.box(OUTSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('is judged with the zones the subject is in now', async () => {
    const h = await makeHarness({ conditions: { zones: { ids: ['z-other'], match: 'any' } } })
    h.center.onObjectEventPersisted(objectEvent(INSIDE, { zones: ['z-other'] }))
    await h.settle()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    h.box(OUTSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    h.box(OUTSIDE, 'trk-1', { zones: ['z-other'] })
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('is judged with the class the subject has now', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(OUTSIDE, 'trk-1', { className: 'animal' })
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('is freed when the track closes', async () => {
    const h = await makeHarness()
    h.box(INSIDE)
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onTrackClosed(track({ deviceId: CAM, trackId: 'trk-1' }), [])
    await h.settle()
    h.box(OUTSIDE)
    await h.settle()
    expect(h.linesOf(REFUSED)).toHaveLength(1)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('is freed when the camera is removed', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    await h.center.removeDeviceData(CAM)
    h.box(OUTSIDE)
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(0)
    expect(h.panel.currentState()).toBe('armed_night')
  })
})

describe('alarm zones — frames and events out of order', () => {
  it('an event judged after a newer frame already showed the subject outside triggers', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    // Before the queued event had its turn, and no frame follows.
    h.box(OUTSIDE)
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('an older frame that arrives late does not move the subject back', async () => {
    const h = await makeHarness()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(INSIDE, 'trk-1', { at: T0 + 5_000 })
    h.box(OUTSIDE, 'trk-1', { at: T0 + 4_000 })
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(0)
    expect(h.panel.currentState()).toBe('armed_night')
  })

  it('an event of an id that was fused before it was judged is held under the survivor', async () => {
    const h = await makeHarness()
    h.center.onTracksFused({ deviceId: CAM, survivorId: 'trk-0', absorbedId: 'trk-1' })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(OUTSIDE, 'trk-0')
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('even through two fusions, with the id in the middle already closed', async () => {
    const h = await makeHarness()
    h.center.onTracksFused({ deviceId: CAM, survivorId: 'trk-0', absorbedId: 'trk-1' })
    h.center.onTracksFused({ deviceId: CAM, survivorId: 'trk-9', absorbedId: 'trk-0' })
    h.center.onTrackClosed(track({ deviceId: CAM, trackId: 'trk-0' }), [])
    await h.settle()
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    h.box(OUTSIDE, 'trk-9')
    await h.settle()
    expect(h.linesOf(MOVED)).toHaveLength(1)
  })
})

describe('alarm zones — a deleted zone', () => {
  const include = (id: string, zoneIds: readonly string[]): ZoneRule =>
    zoneRule({ id, mode: 'include', zoneIds: [...zoneIds] })
  const RIGHT: Zone = {
    ...LEFT,
    id: 'z-right',
    name: 'Yard',
    polygon: [
      { x: 0.6, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0.6, y: 1 },
    ],
  }

  it.each<[string, readonly ZoneRule[]]>([
    ['one zone of an include rule', [include('zr-1', ['z-right', 'z-gone'])]],
    ['all of one include rule', [include('zr-1', ['z-right']), include('zr-2', ['z-gone'])]],
  ])('%s: the include rules are not applied, with one warning', async (_name, rules) => {
    const h = await makeHarness({ state: () => ({ zones: [LEFT, RIGHT], rules: [...rules] }) })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    h.center.onObjectEventPersisted(objectEvent(INSIDE, { trackId: 'trk-2' }))
    await h.settle()
    expect(h.panel.currentState()).toBe('triggered')
    expect(h.linesOf(IGNORED_INCLUDE)).toHaveLength(1)
    expect(h.linesOf(IGNORED_INCLUDE)[0]?.meta).toMatchObject({ missing: ['z-gone'] })
  })

  it('an exclude rule keeps the zones it still has, even beside a broken include rule', async () => {
    const h = await makeHarness({
      state: () => ({
        zones: [LEFT, RIGHT],
        rules: [zoneRule({ zoneIds: [LEFT.id, 'z-gone'] }), include('zr-2', ['z-gone'])],
      }),
    })
    h.center.onObjectEventPersisted(objectEvent(INSIDE))
    await h.settle()
    expect(h.panel.currentState()).toBe('armed_night')
    expect(h.linesOf(IGNORED_EXCLUDE)).toHaveLength(0)
  })
})
