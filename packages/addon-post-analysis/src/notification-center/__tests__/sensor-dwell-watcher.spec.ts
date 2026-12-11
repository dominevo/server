import { sensorChangedAtOf, sensorLevelOf } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type DwellRuleSpec,
  type DwellSensor,
  dwellEpisodeKey,
  SensorDwellWatcher,
} from '../sensor-dwell-watcher.js'

// planning#1145 — the pure clock-driven core: one episode per (rule, sensor), a deadline
// of since + afterSec, a repeat clock, and an end that needs two agreeing reads.
const SEC = 1000
const DOOR: DwellSensor = { sensorId: 41, kind: 'contact' }
const rule = (over: Partial<DwellRuleSpec> = {}): DwellRuleSpec => ({
  ruleId: 'r1',
  state: 'raised',
  afterMs: 600 * SEC,
  notifyOnEnd: false,
  ...over,
})
const rules = (...specs: DwellRuleSpec[]) => new Map(specs.map((s) => [s.ruleId, s]))
const open = (changedAt: number) => ({ level: true, changedAt })
const closed = (changedAt: number) => ({ level: false, changedAt })
const UNKNOWN = { level: undefined, changedAt: undefined }

describe('SensorDwellWatcher', () => {
  it('fires ONCE, at since + afterSec — never before, never again without a repeat', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    w.observe(r, DOOR, open(1_000_000), 1_000_000, 'event')
    expect(w.due(rules(r), 1_000_000 + 599 * SEC)).toEqual([])
    const due = w.due(rules(r), 1_000_000 + 600 * SEC)
    expect(due).toHaveLength(1)
    expect(due[0]).toMatchObject({ phase: 'first', n: 0, deadlineMs: 1_000_000 + 600 * SEC })
    w.markFired(dwellEpisodeKey('r1', 41), 1_000_000 + 600 * SEC)
    expect(w.due(rules(r), 1_000_000 + 99_999 * SEC)).toEqual([])
  })

  it('a clear before the deadline cancels the episode and notifies nothing', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ notifyOnEnd: true })
    w.observe(r, DOOR, open(1000), 1000, 'event')
    const change = w.observe(r, DOOR, closed(2000), 2000, 'event')
    expect(change).toMatchObject({ type: 'ended', notify: false })
    expect(w.due(rules(r), 1_000_000_000)).toEqual([])
    expect(w.episodes()).toEqual([])
  })

  it('repeats every repeatEverySec up to maxRepeats, then stops', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ afterMs: 100 * SEC, repeatEveryMs: 60 * SEC, maxRepeats: 2 })
    w.observe(r, DOOR, open(0), 0, 'event')
    const fireAt = (t: number) => {
      const due = w.due(rules(r), t)
      expect(due).toHaveLength(1)
      w.markFired(dwellEpisodeKey('r1', 41), t)
      return due[0]
    }
    expect(fireAt(100 * SEC)).toMatchObject({ phase: 'first', n: 0 })
    expect(w.due(rules(r), 159 * SEC)).toEqual([])
    expect(fireAt(160 * SEC)).toMatchObject({ phase: 'repeat', n: 1, deadlineMs: 160 * SEC })
    expect(fireAt(220 * SEC)).toMatchObject({ phase: 'repeat', n: 2 })
    expect(w.due(rules(r), 100_000 * SEC)).toEqual([])
  })

  it('without maxRepeats the repeat runs until the sensor clears', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ afterMs: 100 * SEC, repeatEveryMs: 60 * SEC })
    w.observe(r, DOOR, open(0), 0, 'event')
    for (let n = 0; n < 5; n++) {
      const t = (100 + 60 * n) * SEC
      expect(w.due(rules(r), t)).toHaveLength(1)
      w.markFired(dwellEpisodeKey('r1', 41), t)
    }
  })

  it('the end follow-up exists only when notifyOnEnd AND a notice was sent', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ notifyOnEnd: true })
    w.observe(r, DOOR, open(0), 0, 'event')
    w.markFired(dwellEpisodeKey('r1', 41), 600 * SEC)
    expect(w.observe(r, DOOR, closed(700 * SEC), 700 * SEC, 'event')).toMatchObject({
      type: 'ended',
      notify: true,
    })
    const off = rule({ notifyOnEnd: false })
    w.observe(off, DOOR, open(0), 0, 'event')
    w.markFired(dwellEpisodeKey('r1', 41), 600 * SEC)
    expect(w.observe(off, DOOR, closed(1), 700 * SEC, 'event')).toMatchObject({ notify: false })
  })

  it('an unknown or failed reading is inert: nothing starts, nothing ends', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    expect(w.observe(r, DOOR, UNKNOWN, 5, 'read')).toEqual({ type: 'none' })
    expect(w.episodes()).toEqual([])
    w.observe(r, DOOR, open(1), 1, 'event')
    expect(w.observe(r, DOOR, UNKNOWN, 9, 'read')).toEqual({ type: 'none' })
    expect(w.episodes()).toHaveLength(1)
  })

  it('a timestamp refresh while still raised never moves since', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    w.observe(r, DOOR, open(1000), 1000, 'event')
    w.observe(r, DOOR, open(50_000), 60_000, 'read') // availability recovery re-stamped it
    expect(w.episodes()[0]?.since).toBe(1000)
  })

  it('a LOST "opened" starts from the slice lastChangedAt, not from now', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    const change = w.observe(r, DOOR, open(1000), 400 * SEC, 'read')
    expect(change).toMatchObject({ type: 'started' })
    expect(w.episodes()[0]?.since).toBe(1000)
    expect(w.due(rules(r), 600 * SEC)).toHaveLength(0)
    expect(w.due(rules(r), 1000 + 600 * SEC)).toHaveLength(1)
  })

  it('a LOST "closed" ends the episode only after two agreeing reads', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ notifyOnEnd: true })
    w.observe(r, DOOR, open(0), 0, 'event')
    w.markFired(dwellEpisodeKey('r1', 41), 600 * SEC)
    expect(w.observe(r, DOOR, closed(1), 30 * SEC, 'read')).toEqual({ type: 'none' })
    expect(w.episodes()).toHaveLength(1)
    // a read that disagrees resets the count
    w.observe(r, DOOR, open(0), 60 * SEC, 'read')
    expect(w.observe(r, DOOR, closed(1), 90 * SEC, 'read')).toEqual({ type: 'none' })
    expect(w.observe(r, DOOR, closed(1), 120 * SEC, 'read')).toMatchObject({
      type: 'ended',
      notify: true,
    })
  })

  it('one failed read between two clear reads keeps the episode', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    w.observe(r, DOOR, open(0), 0, 'event')
    w.observe(r, DOOR, closed(1), 30 * SEC, 'read')
    w.observe(r, DOOR, UNKNOWN, 60 * SEC, 'read')
    expect(w.episodes()).toHaveLength(1)
  })

  it('a cleared-state rule watches the other level', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ state: 'cleared', afterMs: 60 * SEC })
    expect(w.observe(r, DOOR, open(0), 0, 'event')).toEqual({ type: 'none' })
    w.observe(r, DOOR, closed(10), 10, 'event')
    expect(w.due(rules(r), 10 + 60 * SEC)).toHaveLength(1)
  })

  it('a cover going opening → open is ONE episode (both read raised)', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    const garage: DwellSensor = { sensorId: 7, kind: 'cover' }
    const slice = (state: string, at: number) => ({ state, lastChangedAt: at })
    const read = (s: ReturnType<typeof slice>) => ({
      level: sensorLevelOf('cover', s),
      changedAt: sensorChangedAtOf('cover', s),
    })
    w.observe(r, garage, read(slice('opening', 1000)), 1000, 'event')
    w.observe(r, garage, read(slice('open', 9000)), 9000, 'event')
    expect(w.episodes()).toHaveLength(1)
    expect(w.episodes()[0]?.since).toBe(1000)
  })

  it('a deadline that passed during downtime fires once; the repeat clock restarts from the fire', () => {
    const w = new SensorDwellWatcher()
    const r = rule({ afterMs: 100 * SEC, repeatEveryMs: 60 * SEC })
    w.hydrate([
      {
        ruleId: 'r1',
        sensorId: 41,
        kind: 'contact',
        since: 0,
        firedCount: 0,
        lastFiredAt: 0,
        gateEpoch: 0,
        notified: false,
        gateFalseSince: 0,
        clearReads: 0,
      },
    ])
    const due = w.due(rules(r), 10_000 * SEC)
    expect(due).toHaveLength(1)
    w.markFired(dwellEpisodeKey('r1', 41), 10_000 * SEC)
    expect(w.due(rules(r), 10_000 * SEC)).toEqual([])
    expect(w.due(rules(r), 10_060 * SEC)).toHaveLength(1)
  })

  it('an episode whose rule is gone or disabled is dropped and reported', () => {
    const w = new SensorDwellWatcher()
    const r = rule()
    w.observe(r, DOOR, open(0), 0, 'event')
    const dropped = w.dropUnwatched(new Map())
    expect(dropped.map((e) => e.ruleId)).toEqual(['r1'])
    expect(w.episodes()).toEqual([])
  })

  it('evicts a deleted device', () => {
    const w = new SensorDwellWatcher()
    w.observe(rule(), DOOR, open(0), 0, 'event')
    expect(w.evictDevice(41)).toHaveLength(1)
    expect(w.episodes()).toEqual([])
  })
})
