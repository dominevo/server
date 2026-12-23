import { describe, expect, it } from 'vitest'
import { EPISODE_RENOTIFY_MS, EpisodeTracker } from '../episode-tracker.js'

describe('EpisodeTracker', () => {
  it('starts once, repeats silently, changes on a new reason, ends once', () => {
    let t = 1_000
    const tracker = new EpisodeTracker<string>(() => t)
    expect(tracker.observe('a', 'timeout')).toEqual({ kind: 'started' })
    t = 2_000
    expect(tracker.observe('a', 'timeout')).toEqual({ kind: 'repeat' })
    expect(tracker.observe('a', 'timeout')).toEqual({ kind: 'repeat' })
    expect(tracker.observe('a', 'refused')).toEqual({ kind: 'changed', previousReason: 'timeout' })
    t = 5_000
    expect(tracker.end('a')).toEqual({ reason: 'refused', durationMs: 4_000, repeats: 2 })
    expect(tracker.end('a')).toBeNull()
    expect(tracker.observe('a', 'timeout')).toEqual({ kind: 'started' })
  })

  it('keeps one episode per key', () => {
    const tracker = new EpisodeTracker<string>()
    tracker.observe('a', 'x')
    expect(tracker.observe('b', 'x')).toEqual({ kind: 'started' })
    expect(tracker.isOpen('a')).toBe(true)
    tracker.end('a')
    expect(tracker.isOpen('b')).toBe(true)
  })

  it('says a long failure again once the renotify interval passed, with duration and repeats', () => {
    let t = 0
    const tracker = new EpisodeTracker<string>(() => t, 1_000)
    tracker.observe('a', 'x')
    t = 999
    expect(tracker.observe('a', 'x')).toEqual({ kind: 'repeat' })
    t = 1_000
    expect(tracker.observe('a', 'x')).toEqual({ kind: 'continuing', durationMs: 1_000, repeats: 2 })
    t = 1_500
    expect(tracker.observe('a', 'x')).toEqual({ kind: 'repeat' })
    t = 2_000
    expect(tracker.observe('a', 'x')).toEqual({ kind: 'continuing', durationMs: 2_000, repeats: 4 })
  })

  it('defaults to six hours', () => {
    let t = 0
    const tracker = new EpisodeTracker<string>(() => t)
    tracker.observe('a', 'x')
    t = EPISODE_RENOTIFY_MS - 1
    expect(tracker.observe('a', 'x').kind).toBe('repeat')
    t = EPISODE_RENOTIFY_MS
    expect(tracker.observe('a', 'x').kind).toBe('continuing')
  })
})
