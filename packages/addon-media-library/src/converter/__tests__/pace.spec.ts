import { describe, expect, it } from 'vitest'
import { Pace } from '../pace.js'

describe('the pace of a child, on its latest work', () => {
  const STRETCH = 30_000

  it('is the film between its pictures over the work between them', () => {
    const pace = new Pace(STRETCH)
    pace.started(0)
    for (let i = 0; i <= 10; i += 1) pace.picture(2000 + i * 1000, 100 + i * 2)
    // The two seconds before the first picture are not its pace.
    expect(pace.recent(12_000)).toEqual({ workedMs: 10_000, filmSec: 20 })
  })

  it('forgets what is older than the stretch', () => {
    const pace = new Pace(STRETCH)
    pace.started(0)
    let work = 0
    // An hour of film at three times the pace, then at half of it.
    for (let sec = 0; sec <= 3600; sec += 1) pace.picture((work += 1000 / 3), sec)
    for (let sec = 3601; sec <= 3616; sec += 1) pace.picture((work += 2000), sec)
    const { workedMs, filmSec } = pace.recent(work)
    expect(workedMs).toBeGreaterThanOrEqual(STRETCH)
    expect(workedMs).toBeLessThan(STRETCH + 2000)
    expect(filmSec).toBe(15)
  })

  it('a child that was stopped leaves nothing of its start nor of its last stretch', () => {
    const pace = new Pace(STRETCH)
    let work = 0
    for (let child = 0; child < 10; child += 1) {
      pace.started(work)
      work += 1500
      pace.picture(work, child * 600)
      pace.picture((work += 500), child * 600 + 1)
      work += 1000
      pace.stopped()
    }
    expect(pace.recent(work)).toEqual({ workedMs: 5000, filmSec: 10 })
  })

  it('a child that gives no picture is working for nothing, for as long as it does', () => {
    const pace = new Pace(STRETCH)
    pace.started(1000)
    expect(pace.recent(31_000)).toEqual({ workedMs: 30_000, filmSec: 0 })
    pace.picture(31_000, 0)
    expect(pace.recent(31_000)).toEqual({ workedMs: 0, filmSec: 0 })
    expect(pace.recent(40_000)).toEqual({ workedMs: 9000, filmSec: 0 })
  })

  it('with no child there is nothing to judge', () => {
    const pace = new Pace(STRETCH)
    expect(pace.recent(99_000)).toEqual({ workedMs: 0, filmSec: 0 })
  })
})
