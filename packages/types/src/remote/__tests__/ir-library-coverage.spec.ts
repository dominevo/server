import { describe, expect, it } from 'vitest'
import type { IrPayload } from '../../ir/ir-payload.js'
import { irLibraryCoverage } from '../ir-library-coverage.js'

const train = (...timings: number[]): IrPayload => ({ kind: 'raw', timings })

describe('irLibraryCoverage', () => {
  it('names the asked roles an invented flipper file can serve, with the whole-file matcher', () => {
    const covered = irLibraryCoverage(
      'flipper',
      [
        { name: 'Vol_up', code: train(100, 200) },
        { name: 'CH+', code: train(100, 300) },
        { name: 'Zorblax', code: train(100, 400) },
      ],
      ['volume_up', 'channel_up', 'mute'],
    )
    expect(covered.served).toEqual(['volume_up', 'channel_up'])
    expect(covered.missing).toEqual(['mute'])
  })

  it('reads a smartir on/off pair with the same train as one power toggle, a different pair as power_on / power_off', () => {
    const same = irLibraryCoverage(
      'smartir',
      [
        { name: 'on', code: train(1, 2) },
        { name: 'off', code: train(1, 2) },
      ],
      ['power', 'power_on'],
    )
    expect(same.served).toEqual(['power'])
    const apart = irLibraryCoverage(
      'smartir',
      [
        { name: 'on', code: train(1, 2) },
        { name: 'off', code: train(3, 4) },
      ],
      ['power', 'power_on', 'power_off'],
    )
    expect(apart.served).toEqual(['power_on', 'power_off'])
    expect(apart.missing).toEqual(['power'])
  })

  it('knows the smartir command keys the draft knows', () => {
    const covered = irLibraryCoverage(
      'smartir',
      [{ name: 'volumeUp', code: train(5, 6) }],
      ['volume_up'],
    )
    expect(covered.served).toEqual(['volume_up'])
  })
})
