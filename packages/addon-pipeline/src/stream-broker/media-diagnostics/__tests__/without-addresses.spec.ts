import { describe, expect, it } from 'vitest'
import { withoutAddresses } from '../without-addresses.js'

describe('the words of a failure in the answer of a tool', () => {
  it.each([
    ['dial rtsp://u:p@camera.invalid:554/low failed', 'dial (address) failed'],
    ['connect ECONNREFUSED 192.0.2.7:554', 'connect ECONNREFUSED (address)'],
    ['no keyframe in 4000 ms', 'no keyframe in 4000 ms'],
  ])('%s', (said, shown) => {
    expect(withoutAddresses(said)).toBe(shown)
  })
})
