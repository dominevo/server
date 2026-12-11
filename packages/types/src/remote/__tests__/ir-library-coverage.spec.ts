import { describe, expect, it } from 'vitest'
import type { IrPayload } from '../../ir/ir-payload.js'
import { irLibraryCoverage, type IrLibraryCommand } from '../ir-library-coverage.js'

/** A signed pulse train; `gap` tells one invented train from another. */
const train = (gap: number): IrPayload => ({
  kind: 'raw',
  timings: [9000, -4500, 560, -gap, 560],
})

const command = (name: string, gap: number): IrLibraryCommand => ({
  name,
  group: 'command',
  code: train(gap),
})

describe('irLibraryCoverage', () => {
  it('names the asked roles an invented flipper file can serve, with the whole-file matcher', () => {
    const covered = irLibraryCoverage(
      'flipper',
      [command('Vol_up', 560), command('CH+', 1690), command('Zorblax', 900)],
      ['volume_up', 'channel_up', 'mute'],
    )
    expect(covered.served).toEqual(['volume_up', 'channel_up'])
    expect(covered.missing).toEqual(['mute'])
  })

  it('reads a flipper on/off pair with the same train as one power toggle', () => {
    const covered = irLibraryCoverage(
      'flipper',
      [command('on', 560), command('off', 560)],
      ['power', 'power_on', 'power_off'],
    )
    expect(covered.served).toEqual(['power'])
  })

  it('reads a flipper on/off pair with different trains as power_on / power_off', () => {
    const covered = irLibraryCoverage(
      'flipper',
      [command('on', 560), command('off', 1690)],
      ['power', 'power_on', 'power_off'],
    )
    expect(covered.served).toEqual(['power_on', 'power_off'])
    expect(covered.missing).toEqual(['power'])
  })

  it('reads a smartir on/off pair the same way', () => {
    const same = irLibraryCoverage(
      'smartir',
      [command('on', 560), command('off', 560)],
      ['power', 'power_on'],
    )
    expect(same.served).toEqual(['power'])
    const apart = irLibraryCoverage(
      'smartir',
      [command('on', 560), command('off', 1690)],
      ['power', 'power_on', 'power_off'],
    )
    expect(apart.served).toEqual(['power_on', 'power_off'])
  })

  it('does not count a smartir SOURCE named on, off or mute as a command', () => {
    const covered = irLibraryCoverage(
      'smartir',
      [
        { name: 'on', group: 'source', code: train(560) },
        { name: 'mute', group: 'source', code: train(900) },
      ],
      ['power_on', 'power', 'mute'],
    )
    expect(covered.served).toEqual([])
    expect(covered.missing).toEqual(['power_on', 'power', 'mute'])
  })

  it('knows the smartir command keys the draft knows', () => {
    const covered = irLibraryCoverage('smartir', [command('volumeUp', 560)], ['volume_up'])
    expect(covered.served).toEqual(['volume_up'])
  })

  it('does not serve a role whose code cannot be sent', () => {
    const covered = irLibraryCoverage(
      'smartir',
      [{ name: 'mute', group: 'command', code: { kind: 'pronto', code: 'not pronto' } }],
      ['mute'],
    )
    expect(covered.served).toEqual([])
  })
})
