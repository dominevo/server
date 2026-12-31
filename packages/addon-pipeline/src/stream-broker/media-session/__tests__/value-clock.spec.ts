/** The time of a value on the timeline of a stream: by the picture it was computed on. */
import { describe, expect, it } from 'vitest'
import { PictureClock } from '../picture-clock.js'
import { ValueClock } from '../value-clock.js'

const EPOCH = 1_700_000_000_000

/** A node whose monotonic clock reads `now` when its wall clock reads `EPOCH + now`. */
const wallOf = (now: number): number => EPOCH + now

/** A run of a stream whose newest picture, of time `newestTimeMs`, is seen at `now`. */
function runAt(now: number, ptsBase: number, newestTimeMs: number) {
  const pictures = new PictureClock()
  pictures.begin(newestTimeMs, now)
  const clock = new ValueClock(pictures)
  // The run says the wall clock at the picture placed at `ptsBase`.
  const anchor = { atMs: wallOf(now) - (newestTimeMs - ptsBase), ptsBase }
  clock.begin(anchor, newestTimeMs)
  return { pictures, clock, anchor }
}

describe('the time of a value', () => {
  it('is the time of the picture that was decoded at its moment: ptsBase + (capturedAt - atMs)', () => {
    const { clock, anchor } = runAt(5_000, 12_000, 12_360)

    // 100 ms later a value arrives that was computed on a picture decoded 250 ms before.
    const capturedAt = wallOf(5_100) - 250
    const place = clock.place(capturedAt, 5_100, wallOf(5_100))

    expect(place).toEqual({
      timeMs: anchor.ptsBase + (capturedAt - anchor.atMs),
      by: 'capture',
      behindMs: 150,
      sinceRunMs: 0,
    })
    expect(place?.timeMs).toBe(12_210)
  })

  it('follows the clock of the camera: after an hour of a camera that runs slow it still stands by its own picture', () => {
    const { pictures, clock, anchor } = runAt(0, 0, 0)
    // The camera counts 39 ms for every 40 ms of this node, steadily.
    let timeMs = 0
    for (let now = 40; now <= 3_600_000; now += 40) {
      timeMs += 39
      pictures.came(timeMs, now)
      clock.came(timeMs)
    }
    const now = 3_600_000
    expect(timeMs).toBe(3_510_000)

    // A value computed on the picture that was seen 200 ms ago.
    const place = clock.place(wallOf(now) - 200, now, wallOf(now))

    // Within what the clock of the pictures lets go by before it follows.
    expect(place?.by).toBe('capture')
    expect(Math.abs((place?.behindMs ?? Number.NaN) - 200)).toBeLessThanOrEqual(150)
    // The start of the run alone would put it 90 s after the newest picture.
    expect(anchor.ptsBase + (wallOf(now) - 200 - anchor.atMs) - timeMs).toBe(89_800)
    expect(place?.sinceRunMs).toBeLessThan(-89_800)
    expect(place?.sinceRunMs).toBeGreaterThan(-90_200)
  })

  it('holds a value from the future of the run to the newest picture, and says how far ahead it was', () => {
    const { clock } = runAt(5_000, 0, 360)

    // The clock of the node that decoded it is 300 ms ahead of this one.
    const place = clock.place(wallOf(5_040) + 300, 5_040, wallOf(5_040))

    expect(place).toMatchObject({ timeMs: 360, by: 'held', behindMs: -340 })
  })

  it('places a value older than the run at its start: the time of a stream never goes back', () => {
    const { clock } = runAt(5_000, 12_000, 12_360)

    const place = clock.place(wallOf(5_000) - 2_000, 5_000, wallOf(5_000))

    expect(place).toMatchObject({ timeMs: 12_000, by: 'run-start', behindMs: 2_000 })
  })

  it('gives a value without a moment the time of the newest picture, and no offset: none is made up', () => {
    const { clock } = runAt(5_000, 0, 360)
    clock.came(400)

    expect(clock.place(undefined, 5_040, wallOf(5_040))).toEqual({
      timeMs: 400,
      by: 'unstamped',
      behindMs: null,
      sinceRunMs: null,
    })
    expect(clock.place(Number.NaN, 5_040, wallOf(5_040))?.by).toBe('unstamped')
  })

  it('places nothing before the first run', () => {
    const clock = new ValueClock(new PictureClock())

    expect(clock.place(wallOf(0), 0, wallOf(0))).toBeNull()
  })

  it('starts anew with each run: the newest picture of the run before is forgotten', () => {
    const pictures = new PictureClock()
    const clock = new ValueClock(pictures)
    pictures.begin(900, 1_000)
    clock.begin({ atMs: wallOf(100), ptsBase: 0 }, 900)
    clock.came(940)

    pictures.begin(1_000, 9_000)
    clock.begin({ atMs: wallOf(9_000), ptsBase: 1_000 }, 1_000)

    expect(clock.place(wallOf(9_000), 9_000, wallOf(9_000))).toMatchObject({
      timeMs: 1_000,
      by: 'capture',
      behindMs: 0,
    })
  })
})
