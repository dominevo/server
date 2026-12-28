/**
 * The gate between "a `DeviceStateChanged` arrived for a mapped sensor cap"
 * and "the sensor actually changed".
 *
 * The red tests are the two families measured on camera 101 / contact sensor
 * 4131 on 2026-08-29→30. Neither is a door opening, and both minted a
 * synthetic `contact` track on the camera's timeline:
 *
 *  - the RECOVERY family. The Zigbee entity flaps `off → unavailable → off`
 *    (03:22:37 → 03:23:28, 03:56:51 → 03:58:19, 04:40:05 → 04:45:45). The HA
 *    provider drops the `unavailable` push and writes the recovery, whose
 *    `entryOpen` is still `false` and whose `lastChangedAt` has MOVED. The
 *    kernel mirror diffs the slice, not the boolean, so it emits;
 *  - the COLD-SLICE family. `HaBinarySensorDevice`'s constructor writes
 *    `{ entryOpen: false, lastChangedAt: 0 }` on every device rebuild, and the
 *    real state lands seconds later with a `lastChangedAt` HOURS old. Two
 *    emissions, no transition.
 *
 * 30 of 35 contact events in that window were one of these. A real cycle
 * (03:41:06 open, 03:41:17 close) must still pass — BOTH edges: the timeline
 * marker is not the doorbell's rising edge, a door closing is an event too.
 *
 * And the caps with no level at all (`doorbell`, `button`, `presence`,
 * `event-emitter`) must pass through untouched.
 * Suppressing those is the failure this repo already shipped once — camera
 * 101's press of 2026-08-08 06:59Z produced a row, a ring and no marker.
 */
import { describe, expect, it } from 'vitest'
import { SensorTransitionGate } from '../services/sensor-transition-gate.js'

const SENSOR = 4131
const STARTED_AT = 1_788_000_000_000
/** A KNOWN value with an UNKNOWN change time — see the gate's header, "A
 *  placeholder slice is not a state". Not 0 (a placeholder), never fresh. */
const KNOWN_BUT_OLD = 1

/** A gate whose clock and start floor are fixed, so no test reads Date.now(). */
function gate(nowMs = STARTED_AT + 60_000): SensorTransitionGate {
  return new SensorTransitionGate({
    startedAtMs: STARTED_AT,
    now: () => nowMs,
  })
}

describe('SensorTransitionGate', () => {
  it('drops the availability recovery: entryOpen unchanged, only lastChangedAt moved', () => {
    const g = gate()
    // The steady state the mirror already holds.
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: false,
        lastChangedAt: STARTED_AT - 3_600_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-inactive' })
    // `unavailable → off`: the provider re-writes with a FRESH lastChangedAt.
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: false,
        lastChangedAt: STARTED_AT + 59_000,
      }),
    ).toEqual({ changed: false, reason: 'no-change' })
  })

  it('drops the cold-slice rebuild pair', () => {
    const g = gate()
    // `HaBinarySensorDevice` constructor: a placeholder, not a state.
    expect(g.observe(SENSOR, 'contact', { entryOpen: false, lastChangedAt: 0 })).toEqual({
      changed: false,
      reason: 'cold-slice',
    })
    // The real state, hours old — the FIRST sighting, since the placeholder
    // remembered nothing.
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: false,
        lastChangedAt: STARTED_AT - 24_000_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-inactive' })
  })

  it('passes BOTH edges of a real open/close cycle', () => {
    const g = gate()
    g.observe(SENSOR, 'contact', {
      entryOpen: false,
      lastChangedAt: STARTED_AT - 3_600_000,
    })
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: true,
        lastChangedAt: STARTED_AT + 60_000,
      }),
    ).toEqual({ changed: true })
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: false,
        lastChangedAt: STARTED_AT + 72_000,
      }),
    ).toEqual({ changed: true })
  })

  it('passes a cap with no boolean level through untouched, every time', () => {
    const g = gate()
    // A doorbell press carries no level — the ARRIVAL is the event. Three in a
    // row must be three markers, not one plus two `no-change`.
    for (let i = 0; i < 3; i++) {
      expect(g.observe(101, 'doorbell', { lastPressedAt: STARTED_AT + i })).toEqual({
        changed: true,
      })
    }
    expect(g.observe(700, 'button', {})).toEqual({ changed: true })
    expect(g.observe(702, 'presence', { state: 'home' })).toEqual({
      changed: true,
    })
  })

  // C1 (alarm Phase 2 review): a placeholder `closed` remembered as a baseline
  // turned the real, hours-old `open` into an OPENING after a provider
  // respawn — and on an armed panel, an opening fires the siren.
  it('a placeholder followed by a long-open door is NOT an opening', () => {
    const g = gate()
    expect(g.observe(SENSOR, 'contact', { entryOpen: false, lastChangedAt: 0 })).toEqual({
      changed: false,
      reason: 'cold-slice',
    })
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: true,
        lastChangedAt: STARTED_AT - 3_600_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-stale-active' })
  })

  it('a placeholder is dropped for a pass-through cap too, and counted', () => {
    let now = STARTED_AT + 60_000
    const g = new SensorTransitionGate({
      startedAtMs: STARTED_AT,
      now: () => now,
    })
    expect(g.observe(SENSOR, 'presence', { state: 'home', lastChangedAt: 0 })).toEqual({
      changed: false,
      reason: 'cold-slice',
    })
    now += 700_000
    expect(g.takeDropSummary(now)).toEqual([
      { deviceId: SENSOR, capName: 'presence', reason: 'cold-slice', count: 1 },
    ])
  })

  it('a first sighting that is already OPEN needs a fresh upstream transition', () => {
    // Hydration of a door that has been open for hours — errs towards silence
    // and says so, rather than inventing an opening at restart time.
    expect(
      gate().observe(SENSOR, 'contact', {
        entryOpen: true,
        lastChangedAt: STARTED_AT - 3_600_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-stale-active' })
    // A door that opened WHILE we were watching, seconds ago, is a real rise
    // even though it is the first slice this process ever saw.
    expect(
      gate().observe(SENSOR, 'contact', {
        entryOpen: true,
        lastChangedAt: STARTED_AT + 50_000,
      }),
    ).toEqual({ changed: true })
  })

  it('keeps the per-(device, cap) memories apart', () => {
    const g = gate()
    g.observe(SENSOR, 'contact', {
      entryOpen: false,
      lastChangedAt: STARTED_AT,
    })
    // A DIFFERENT sensor's first `false` is its own baseline, not 4131's.
    expect(
      g.observe(9999, 'contact', {
        entryOpen: false,
        lastChangedAt: STARTED_AT,
      }),
    ).toEqual({
      changed: false,
      reason: 'baseline-seeded-inactive',
    })
    // A different cap on the SAME device likewise.
    expect(
      g.observe(SENSOR, 'tamper', {
        tampered: true,
        lastChangedAt: STARTED_AT + 59_000,
      }),
    ).toEqual({ changed: true })
  })

  it('refuses a source cap whose slice carries no boolean, and does not remember it', () => {
    const g = gate()
    expect(g.observe(SENSOR, 'contact', {})).toEqual({
      changed: false,
      reason: 'non-boolean-value',
    })
    // The memory is untouched, so the next real slice is still a first sighting.
    expect(
      g.observe(SENSOR, 'contact', {
        entryOpen: false,
        lastChangedAt: STARTED_AT,
      }),
    ).toEqual({
      changed: false,
      reason: 'baseline-seeded-inactive',
    })
  })
})

describe('SensorTransitionGate — the drop summary', () => {
  it('summarises per (device, cap, reason) and flushes once per window', () => {
    let now = STARTED_AT
    const g = new SensorTransitionGate({
      startedAtMs: STARTED_AT,
      now: () => now,
      summaryWindowMs: 600_000,
    })
    // Camera motion churn: the flood this must never log line-by-line.
    for (let i = 0; i < 500; i++) {
      now += 1_000
      g.observe(101, 'motion', { detected: false, lastDetectedAt: STARTED_AT })
    }
    // Nothing flushed yet — still inside the first window? No: 500 s of ticks
    // is inside 600 s, so the window is still open.
    expect(g.takeDropSummary(now)).toEqual([])
    now += 200_000
    const flushed = g.takeDropSummary(now)
    expect(flushed).toEqual([
      {
        deviceId: 101,
        capName: 'motion',
        reason: 'baseline-seeded-inactive',
        count: 1,
      },
      { deviceId: 101, capName: 'motion', reason: 'no-change', count: 499 },
    ])
    // Draining resets the window and the counters.
    expect(g.takeDropSummary(now)).toEqual([])
  })
})

/**
 * A cover is a LEVEL, but its level is a state WORD (`open`, `opening`, …),
 * not a boolean — and its slice also carries `position`, which ticks all the
 * way through a travel. Passing it through as "arrival is the event" would
 * write a row per linked camera, and an NC evaluation, for every tick and for
 * every same-state republish. Only a change of the word is a transition.
 */
describe('SensorTransitionGate — a cover transitions on its state word', () => {
  const COVER = 812
  const slice = (state: string, position: number | null): Record<string, unknown> => ({
    state,
    position,
    tiltPosition: null,
    lastChangedAt: STARTED_AT + 1_000,
  })

  it('opening → open is two events', () => {
    const g = gate()
    expect(g.observe(COVER, 'cover', slice('closed', 0))).toEqual({
      changed: false,
      reason: 'baseline-seeded-inactive',
    })
    expect(g.observe(COVER, 'cover', slice('opening', 5))).toEqual({
      changed: true,
    })
    expect(g.observe(COVER, 'cover', slice('open', 100))).toEqual({
      changed: true,
    })
  })

  it('a position-only update is no event', () => {
    const g = gate()
    g.observe(COVER, 'cover', slice('closed', 0))
    g.observe(COVER, 'cover', slice('opening', 5))
    expect(g.observe(COVER, 'cover', slice('opening', 40))).toEqual({
      changed: false,
      reason: 'no-change',
    })
    expect(g.observe(COVER, 'cover', slice('opening', 75))).toEqual({
      changed: false,
      reason: 'no-change',
    })
  })

  it('a same-state republish is no event, and is counted in the drop summary', () => {
    let now = STARTED_AT + 60_000
    const g = new SensorTransitionGate({
      startedAtMs: STARTED_AT,
      now: () => now,
    })
    g.observe(COVER, 'cover', slice('open', 100))
    expect(g.observe(COVER, 'cover', slice('open', 100))).toEqual({
      changed: false,
      reason: 'no-change',
    })
    now += 700_000
    expect(g.takeDropSummary(now)).toEqual([
      {
        deviceId: COVER,
        capName: 'cover',
        reason: 'baseline-seeded-stale-active',
        count: 1,
      },
      { deviceId: COVER, capName: 'cover', reason: 'no-change', count: 1 },
    ])
  })

  // FIRST SIGHTING — the boolean kinds' rule, on the word. After a runner
  // respawn the gate's memory is empty and the next slice is usually the next
  // REAL change: on a two-word cover (Velux, HA: closed/open only) seeding
  // and dropping it would lose the whole opening.
  it('a fresh first-sighting `open` after the gate started is an event', () => {
    const now = STARTED_AT + 60_000
    const g = new SensorTransitionGate({
      startedAtMs: STARTED_AT,
      now: () => now,
    })
    expect(
      g.observe(COVER, 'cover', {
        state: 'open',
        position: 100,
        tiltPosition: null,
        lastChangedAt: now - 2_000,
      }),
    ).toEqual({ changed: true })
  })

  it('a stale first-sighting `open` (changed before the gate started) is seeded and dropped', () => {
    const g = gate()
    expect(
      g.observe(COVER, 'cover', {
        state: 'open',
        position: 100,
        tiltPosition: null,
        lastChangedAt: STARTED_AT - 3_600_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-stale-active' })
  })

  it('a first-sighting `closed` is seeded and dropped, however fresh', () => {
    const now = STARTED_AT + 60_000
    const g = new SensorTransitionGate({
      startedAtMs: STARTED_AT,
      now: () => now,
    })
    expect(
      g.observe(COVER, 'cover', {
        state: 'closed',
        position: 0,
        tiltPosition: null,
        lastChangedAt: now - 1_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-inactive' })
  })

  it('a placeholder `closed` then the real, long-open cover is NOT an opening', () => {
    const g = gate()
    expect(
      g.observe(COVER, 'cover', {
        state: 'closed',
        position: 0,
        tiltPosition: null,
        lastChangedAt: 0,
      }),
    ).toEqual({ changed: false, reason: 'cold-slice' })
    expect(
      g.observe(COVER, 'cover', {
        state: 'open',
        position: 100,
        tiltPosition: null,
        lastChangedAt: STARTED_AT - 3_600_000,
      }),
    ).toEqual({ changed: false, reason: 'baseline-seeded-stale-active' })
  })

  it('a slice without a state word is dropped, and remembers nothing', () => {
    const g = gate()
    g.observe(COVER, 'cover', slice('closed', 0))
    expect(g.observe(COVER, 'cover', { position: 10 })).toEqual({
      changed: false,
      reason: 'non-word-value',
    })
    expect(g.observe(COVER, 'cover', slice('opening', 10))).toEqual({
      changed: true,
    })
  })
})

/**
 * A lock is a level too, on its `state` word with `locked` at rest. It used to
 * pass through, and the placeholder `unlocked` a provider constructor writes
 * after a respawn was an unlock the armed panel could fire on (C1).
 */
describe('SensorTransitionGate — a lock transitions on its state word', () => {
  const LOCK = 901
  const lock = (state: string, lastChangedAt: number): Record<string, unknown> => ({
    state,
    lastChangedAt,
  })

  it('the constructor placeholder `unlocked` is no unlock', () => {
    const g = gate()
    expect(g.observe(LOCK, 'lock-control', lock('unlocked', 0))).toEqual({
      changed: false,
      reason: 'cold-slice',
    })
    // The real state: locked for hours. Seeds, silently.
    expect(g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT - 3_600_000))).toEqual({
      changed: false,
      reason: 'baseline-seeded-inactive',
    })
  })

  it('locked → unlocked → locked is two events; a same-word republish is none', () => {
    const g = gate()
    g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT - 3_600_000))
    expect(g.observe(LOCK, 'lock-control', lock('unlocked', STARTED_AT + 50_000))).toEqual({
      changed: true,
      bolt: true,
    })
    expect(g.observe(LOCK, 'lock-control', lock('unlocked', STARTED_AT + 55_000))).toEqual({
      changed: false,
      reason: 'no-change',
    })
    expect(g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT + 58_000))).toEqual({
      changed: true,
      bolt: false,
    })
  })

  it('the real rest word arriving after a stale active word is unknown → real, no event (planning#396)', () => {
    const g = gate()
    expect(g.observe(LOCK, 'lock-control', lock('unlocked', STARTED_AT - 3_600_000))).toEqual({
      changed: false,
      reason: 'baseline-seeded-stale-active',
    })
    // The real state lands: locked for hours. Unknown → real is no event.
    expect(g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT - 3_600_000)).changed).toBe(
      false,
    )
  })

  it('a slice with no numeric stamp is a placeholder, remembers nothing (planning#396)', () => {
    const g = gate()
    for (const bad of [{ state: 'unlocked' }, { state: 'unlocked', lastChangedAt: null }]) {
      expect(g.observe(LOCK, 'lock-control', bad)).toEqual({ changed: false, reason: 'cold-slice' })
    }
    expect(g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT - 3_600_000)).changed).toBe(
      false,
    )
  })

  it('a FRESH active word seen first is still remembered, so locking after it is an event', () => {
    const g = gate()
    expect(g.observe(LOCK, 'lock-control', lock('unlocked', STARTED_AT + 50_000)).changed).toBe(
      true,
    )
    expect(g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT + 55_000)).changed).toBe(true)
  })

  it('a first-sighting `unlocked` is an event only when fresh', () => {
    expect(gate().observe(LOCK, 'lock-control', lock('unlocked', STARTED_AT - 3_600_000))).toEqual({
      changed: false,
      reason: 'baseline-seeded-stale-active',
    })
    expect(gate().observe(LOCK, 'lock-control', lock('unlocked', STARTED_AT + 50_000))).toEqual({
      changed: true,
      bolt: true,
    })
  })

  // A provider that REPLAYS a cached value after a respawn knows the value but
  // not when it changed, and stamps it `1` (epoch + 1 ms): not a placeholder,
  // never fresh (Homematic `HM_SEEDED_CHANGED_AT`). Stamped `now` it cleared
  // the floor, and a lock unlocked for hours became an unlock an armed rule
  // could fire on.
  it('a first-sighting `unlocked` carrying the known-but-old stamp (1) is seeded, not emitted', () => {
    const g = gate()
    expect(g.observe(LOCK, 'lock-control', lock('unlocked', KNOWN_BUT_OLD))).toEqual({
      changed: false,
      reason: 'baseline-seeded-stale-active',
    })
    // …and it IS a baseline: the real lock that follows is a transition.
    expect(g.observe(LOCK, 'lock-control', lock('locked', STARTED_AT + 50_000))).toEqual({
      changed: true,
      bolt: false,
    })
  })

  // The slices `addon-matter-broker` writes over a restart (`matter-change-stamp.spec.ts`
  // there proves them): its placeholder, the value read again, then what the lock pushes.
  it.each([
    ['its restored change time', STARTED_AT - 3_600_000],
    ['an unknown change time', KNOWN_BUT_OLD],
  ])('a lock already unlocked, read again at a restart with %s, is no opening', (_name, stamp) => {
    const g = gate()
    const slice = (state: string, lastChangedAt: number) => ({
      state,
      notFullyLocked: false,
      codeRequired: false,
      lastChangedAt,
    })
    const seen = [
      slice('unlocked', 0),
      slice('unlocked', stamp),
      slice('locked', STARTED_AT + 50_000),
      slice('unlocked', STARTED_AT + 55_000),
    ].map((s) => g.observe(LOCK, 'lock-control', s).changed)
    expect(seen).toEqual([false, false, true, true])
  })
})

/**
 * The slices `addon-matter-broker` writes, in the order it writes them. Its own
 * `matter-change-stamp.spec.ts` proves the stamps; here is what the gate makes of them.
 */
describe('SensorTransitionGate — a Matter level read again', () => {
  const OLD = STARTED_AT - 3_600_000
  const BACK = STARTED_AT + 50_000
  const DEVICE = 77
  const shapes = [
    { cap: 'lock-control', slice: (open: boolean) => ({ state: open ? 'unlocked' : 'locked' }) },
    { cap: 'contact', slice: (open: boolean) => ({ entryOpen: open }) },
  ]
  const cases: readonly [string, readonly (readonly [boolean, number])[], number][] = [
    [
      'opened while the link was lost',
      [
        [false, 0],
        [false, OLD],
        [true, BACK],
      ],
      1,
    ],
    [
      'a refresh read, then the push of the same value',
      [
        [false, OLD],
        [true, BACK],
        [true, BACK],
      ],
      1,
    ],
    [
      'a restart over an open one',
      [
        [false, 0],
        [true, OLD],
      ],
      0,
    ],
    [
      'a kept value, then the same one read',
      [
        [true, 0],
        [true, OLD],
      ],
      0,
    ],
    [
      'a kept value, then a different one read',
      [
        [false, 0],
        [true, KNOWN_BUT_OLD],
      ],
      0,
    ],
    [
      'a link lost and back with the same value',
      [
        [true, OLD],
        [true, OLD],
      ],
      0,
    ],
  ]
  describe.each(shapes)('$cap', ({ cap, slice }) => {
    it.each(cases)('%s', (_name, steps, events) => {
      const g = gate()
      const changed = steps.filter(
        ([open, lastChangedAt]) =>
          g.observe(DEVICE, cap, { ...slice(open), lastChangedAt }).changed,
      )
      expect(changed).toHaveLength(events)
    })
  })
})

/**
 * After a restart of the whole hub the gate has seen nothing. An opening the provider found by
 * comparing with the restored value is stamped now, and that alone makes a first sighting fire.
 */
describe.each([
  ['lock-control', { state: 'unlocked' }, 'lastChangedAt'],
  ['contact', { entryOpen: true }, 'lastChangedAt'],
  ['smoke', { detected: true }, 'lastChangedAt'],
  ['carbon-monoxide', { detected: true }, 'lastChangedAt'],
  ['flood', { flooded: true }, 'lastChangedAt'],
  ['motion', { detected: true }, 'lastDetectedAt'],
])('SensorTransitionGate — %s first seen active', (cap, level, stamp) => {
  it.each([
    ['stamped now fires', STARTED_AT + 60_000, true],
    ['with a restored time is silent', STARTED_AT - 3_600_000, false],
    ['at an unknown time is silent', KNOWN_BUT_OLD, false],
  ])('%s', (_name, at, changed) => {
    expect(gate().observe(77, cap, { ...level, [stamp]: at }).changed).toBe(changed)
  })
})

/**
 * An appliance cycle (`running-state`, D-appliance-cycle): the level is the
 * `running` boolean. The slice also carries `lastFetchedAt`, which ticks on
 * every provider refresh, so the kernel mirror emits on a refresh that moved
 * nothing — only the FLIP is a cycle edge.
 */
describe('SensorTransitionGate — running-state', () => {
  const DISHWASHER = 9001
  const slice = (running: boolean | null, since: number | null, fetchedAt: number) => ({
    running,
    since,
    source: 'native',
    phase: running === false ? 'Finished' : 'Run',
    lastFetchedAt: fetchedAt,
  })

  it('a flip true→false is one transition; a refresh that leaves it false is none', () => {
    const g = gate()
    g.observe(DISHWASHER, 'running-state', slice(true, STARTED_AT + 1_000, STARTED_AT + 1_000))
    expect(
      g.observe(DISHWASHER, 'running-state', slice(false, STARTED_AT + 5_000, STARTED_AT + 5_000)),
    ).toEqual({ changed: true })
    expect(
      g.observe(DISHWASHER, 'running-state', slice(false, STARTED_AT + 5_000, STARTED_AT + 9_000)),
    ).toEqual({ changed: false, reason: 'no-change' })
  })

  it('a refresh that leaves it running is none either, and the start is a transition', () => {
    const g = gate()
    g.observe(DISHWASHER, 'running-state', slice(false, STARTED_AT - 5_000, STARTED_AT + 1_000))
    expect(
      g.observe(DISHWASHER, 'running-state', slice(true, STARTED_AT + 2_000, STARTED_AT + 2_000)),
    ).toEqual({ changed: true })
    expect(
      g.observe(DISHWASHER, 'running-state', slice(true, STARTED_AT + 2_000, STARTED_AT + 8_000)),
    ).toEqual({ changed: false, reason: 'no-change' })
  })

  it('an unknown reading (running null) is dropped and remembers nothing', () => {
    const g = gate()
    g.observe(DISHWASHER, 'running-state', slice(true, STARTED_AT + 1_000, STARTED_AT + 1_000))
    expect(g.observe(DISHWASHER, 'running-state', slice(null, null, STARTED_AT + 2_000))).toEqual({
      changed: false,
      reason: 'non-boolean-value',
    })
    // The recovery to the SAME value is not a flip.
    expect(
      g.observe(DISHWASHER, 'running-state', slice(true, STARTED_AT + 1_000, STARTED_AT + 3_000)),
    ).toEqual({ changed: false, reason: 'no-change' })
  })

  it('a first sighting seeds: a long-running machine at boot is not a start', () => {
    const g = gate()
    expect(
      g.observe(DISHWASHER, 'running-state', slice(true, STARTED_AT - 3_600_000, STARTED_AT)),
    ).toEqual({ changed: false, reason: 'baseline-seeded-stale-active' })
    expect(
      g.observe(
        DISHWASHER,
        'running-state',
        slice(false, STARTED_AT + 10_000, STARTED_AT + 10_000),
      ),
    ).toEqual({ changed: true })
  })
})

describe('SensorTransitionGate — enum-sensor (planning#396)', () => {
  const ENUM = 5116
  const enumSlice = (value: unknown): Record<string, unknown> => ({
    value,
    lastFetchedAt: STARTED_AT + 5_000,
  })

  it('never passes a slice with a null or missing value, and remembers nothing from it', () => {
    const g = gate()
    expect(g.observe(ENUM, 'enum-sensor', enumSlice(null))).toEqual({
      changed: false,
      reason: 'non-word-value',
    })
    expect(g.observe(ENUM, 'enum-sensor', { lastFetchedAt: 1 })).toEqual({
      changed: false,
      reason: 'non-word-value',
    })
    // The first real word is still a first sighting, not a change from a null.
    expect(g.observe(ENUM, 'enum-sensor', enumSlice('idle'))).toEqual({
      changed: false,
      reason: 'baseline-seeded-inactive',
    })
  })

  it('a repeated value never passes, even as lastFetchedAt ticks', () => {
    const g = gate()
    g.observe(ENUM, 'enum-sensor', enumSlice('idle'))
    expect(g.observe(ENUM, 'enum-sensor', enumSlice('idle'))).toEqual({
      changed: false,
      reason: 'no-change',
    })
  })

  it('the first sighting is a baseline, and a real A to B passes', () => {
    const g = gate()
    expect(g.observe(ENUM, 'enum-sensor', enumSlice('heating')).changed).toBe(false)
    expect(g.observe(ENUM, 'enum-sensor', enumSlice('idle'))).toEqual({ changed: true })
    expect(g.observe(ENUM, 'enum-sensor', enumSlice('heating'))).toEqual({ changed: true })
  })
})

/**
 * One opening of a lock can arrive as several edges (planning#1683): a badge pulls the latch
 * (`door-open`) and the latch falls back (`unlocked`). Every edge is still a change - a row, a
 * rule that names no edge - but only the first one is THE opening for the alarm's rules. What the
 * BOLT did is told beside it, and has its own describe below.
 */
describe('SensorTransitionGate - one opening of a lock is told once to the alarm', () => {
  const LOCK = 902
  const at = (seconds: number) => STARTED_AT + seconds * 1000
  const walk = (g: SensorTransitionGate, steps: readonly (readonly [string, number])[]) =>
    steps.map(([state, seconds]) => {
      const verdict = g.observe(LOCK, 'lock-control', { state, lastChangedAt: at(seconds) })
      if (!verdict.changed) return verdict
      const { bolt: _bolt, ...rest } = verdict
      return rest
    })
  /** A gate that has seen the lock locked, for hours. */
  const lockedGate = () => {
    const g = gate()
    walk(g, [['locked', -3600]])
    return g
  }
  const NEW = { changed: true }
  const REPEATED = { changed: true, repeated: true }

  it('the latch and its fall back are one opening', () => {
    expect(
      walk(lockedGate(), [
        ['door-open', 10],
        ['unlocked', 13],
      ]),
    ).toEqual([NEW, REPEATED])
  })

  it('unlocked, then the latch at once, is one opening', () => {
    expect(
      walk(lockedGate(), [
        ['unlocked', 10],
        ['door-open', 11],
        ['unlocked', 14],
      ]),
    ).toEqual([NEW, REPEATED, REPEATED])
  })

  it('a motion or a fault in between does not make it a second opening', () => {
    expect(
      walk(lockedGate(), [
        ['unlocked', 10],
        ['unlocking', 11],
        ['unlocked', 12],
        ['jammed', 13],
        ['unlocked', 14],
      ]),
    ).toEqual([NEW, NEW, REPEATED, NEW, REPEATED])
  })

  it('locking in between makes it a new opening, and a new lock', () => {
    expect(
      walk(lockedGate(), [
        ['unlocked', 10],
        ['locking', 20],
        ['locked', 21],
        ['unlocked', 30],
      ]),
    ).toEqual([NEW, NEW, NEW, NEW])
  })

  it('the latch pulled long after an unlock is somebody opening the door again', () => {
    expect(
      walk(lockedGate(), [
        ['unlocked', 10],
        ['door-open', 300],
        ['unlocked', 303],
      ]),
    ).toEqual([NEW, NEW, REPEATED])
  })

  it('an opening from before this process counts: its fall back is not a new one', () => {
    const g = gate()
    walk(g, [['door-open', -5]])
    expect(walk(g, [['unlocked', 2]])).toEqual([REPEATED])
  })

  it('a placeholder slice is not remembered as a side', () => {
    const g = gate(STARTED_AT + 11_000)
    g.observe(LOCK, 'lock-control', { state: 'unlocked', lastChangedAt: 0 })
    expect(walk(g, [['unlocked', 10]])).toEqual([NEW])
  })
})

/** A linked door contact replaces the word; the bolt's own is beside it (planning#1702). */
describe('SensorTransitionGate - a lock edge is its bolt changing side', () => {
  const LOCK = 903
  const slice = (state: string, boltState: string, seconds: number) => ({
    state,
    boltState,
    lastChangedAt: STARTED_AT + seconds * 1000,
  })
  const lockedGate = () => {
    const g = gate()
    g.observe(LOCK, 'lock-control', slice('locked', 'locked', -3600))
    return g
  }
  const DROPPED = { changed: false, reason: 'no-change' }

  it('the door on a thrown bolt is a change, and no edge of the bolt', () => {
    const g = lockedGate()
    const open = g.observe(LOCK, 'lock-control', slice('door-open', 'locked', 10))
    expect(open).toEqual({ changed: true, bolt: 'neither' })
    const shut = g.observe(LOCK, 'lock-control', slice('locked', 'locked', 10))
    expect(shut).toEqual({ changed: true, bolt: 'neither' })
  })

  it('a bolt that moves behind the open door is an event of its own, once', () => {
    const g = lockedGate()
    g.observe(LOCK, 'lock-control', slice('door-open', 'locked', 10))
    const moved = slice('door-open', 'unlocked', 20)
    expect(g.observe(LOCK, 'lock-control', moved)).toEqual({
      changed: true,
      bolt: true,
      behindOpenDoor: true,
    })
    expect(g.observe(LOCK, 'lock-control', moved)).toEqual(DROPPED)
    expect(g.observe(LOCK, 'lock-control', slice('unlocked', 'unlocked', 20))).toMatchObject({
      bolt: 'neither',
    })
  })

  it('two words that disagree tell no edge; the slice after them does', () => {
    const g = lockedGate()
    g.observe(LOCK, 'lock-control', slice('door-open', 'locked', 10))
    const torn = g.observe(LOCK, 'lock-control', slice('locked', 'unlocked', 20))
    expect(torn).toEqual({ changed: true, bolt: 'neither' })
    expect(g.observe(LOCK, 'lock-control', slice('unlocked', 'unlocked', 20))).toMatchObject({
      changed: true,
      bolt: true,
    })
  })

  it('a bolt first seen thrown behind an open door did not lock just now', () => {
    const first = gate().observe(LOCK, 'lock-control', slice('door-open', 'locked', 50))
    expect(first).toEqual({ changed: true, bolt: 'neither' })
  })
})
