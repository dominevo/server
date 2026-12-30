import type { HubMessage } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { RecordedViewer } from '../recorded-source.js'
import { HOME, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'

/** A stream that may leave its live pictures, and does not. */
const recorded = (): RecordedViewer => ({
  profiles: async () => [],
  play: () => {
    throw new Error('nothing of the recordings is asked for')
  },
  close: () => {},
})

const goLive = { t: 'goLive', stream: 1 } as const

describe.each(['web-socket', 'data-channel'] as const)('goLive on live pictures, %s', (carrier) => {
  const playing = async (): Promise<SessionRig> => {
    const rig = new SessionRig(carrier, HOME, { recorded })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, LOW))
    await rig.run(700)
    return rig
  }
  const answers = (rig: SessionRig): readonly HubMessage[] =>
    rig.said('state').filter(({ cmd }) => cmd !== undefined)

  it('is answered each time with what is true, begins no run, and the pictures go on', async () => {
    const rig = await playing()
    const runs = rig.said('run').length
    const pictures = rig.page.units(1).length
    for (const cmd of [7, 8]) {
      rig.page.say({ ...goLive, cmd })
      await rig.run(250)
    }
    expect(answers(rig)).toEqual([
      { t: 'state', stream: 1, state: 'live', cmd: 7 },
      { t: 'state', stream: 1, state: 'live', cmd: 8 },
    ])
    expect(rig.said('run')).toHaveLength(runs)
    expect(rig.said('refused')).toEqual([])
    const since = rig.page.units(1).slice(pictures - 1)
    expect(since.length).toBeGreaterThan(5)
    const numbers = since.map(({ header }) => (header.kind === 'video-unit' ? header.seq : -1))
    expect(numbers).toEqual(numbers.map((_, at) => (numbers[0] ?? 0) + at))
  })

  it('says nothing without a number', async () => {
    const rig = await playing()
    const said = rig.page.texts.length
    rig.page.say(goLive)
    await rig.run(100)
    expect(rig.page.texts).toHaveLength(said)
  })
})
