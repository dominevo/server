import { describe, expect, it } from 'vitest'

import { readInitFacts, readPartFacts } from '../part-facts.js'
import { box, fragment, initSegment, NON_SYNC, SYNC } from './fmp4-fixtures.js'

describe('readInitFacts', () => {
  it('reads the VIDEO track, not the first track', () => {
    expect(readInitFacts(initSegment({ videoTrackId: 2, timescale: 90_000 }))).toEqual({
      videoTrackId: 2,
      timescale: 90_000,
    })
  })

  it('is null for an init with no moov', () => {
    expect(readInitFacts(box('ftyp', [1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull()
  })
})

describe('readPartFacts', () => {
  const init = { videoTrackId: 2, timescale: 90_000 }

  it('sums the video trun durations in ms and reads a sync first sample as independent', () => {
    const facts = readPartFacts(
      fragment({ videoTrackId: 2, durations: [3600, 3600, 3600], firstFlags: SYNC }),
      init,
    )
    expect(facts).toEqual({ durationMs: 120, independent: true })
  })

  it('reads a non-sync first sample as NOT independent', () => {
    const facts = readPartFacts(
      fragment({ videoTrackId: 2, durations: [22_500], firstFlags: NON_SYNC }),
      init,
    )
    expect(facts).toEqual({ durationMs: 250, independent: false })
  })

  it('takes durations from the tfhd default when the trun carries none', () => {
    const facts = readPartFacts(
      fragment({
        videoTrackId: 2,
        durations: [0, 0, 0, 0],
        firstFlags: SYNC,
        durationInTfhd: 9000,
      }),
      init,
    )
    expect(facts?.durationMs).toBe(400)
  })

  it('ignores the audio traf', () => {
    // The audio traf in the fixture is one 1024-tick sample; reading it would give ~21 ms.
    const facts = readPartFacts(
      fragment({ videoTrackId: 2, durations: [45_000], firstFlags: SYNC }),
      init,
    )
    expect(facts?.durationMs).toBe(500)
  })

  it('is null for a fragment with no video traf', () => {
    expect(
      readPartFacts(fragment({ videoTrackId: 9, durations: [100], firstFlags: SYNC }), init),
    ).toBeNull()
  })
})
