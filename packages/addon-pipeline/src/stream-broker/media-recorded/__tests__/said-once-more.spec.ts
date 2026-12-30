/**
 * After a `goLive` a page does not know whether the hub kept its pause, and may say `pause` or
 * `resume` once more than it has to (planning#1368).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { CAMERA, fakeAllTime, RecordedRig } from './fixtures/recorded-rig.js'
import { T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

describe.each(['web-socket', 'data-channel'] as const)('said once more on a %s', (carrier) => {
  it('a resume of a recording that runs changes nothing', async () => {
    const rig = new RecordedRig(undefined, { carrier })
    rig.openAt(AT)
    await rig.run(1_000)
    const said = rig.page.texts.length
    rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
    await rig.run(1_000)
    expect(rig.page.texts).toHaveLength(said)
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + 1_000)
  })

  it('a pause of one that stands still changes nothing', async () => {
    const rig = new RecordedRig(undefined, { carrier })
    rig.openAt(AT)
    await rig.run(1_000)
    rig.ask({ t: 'pause', ...STREAM })
    await rig.run(200)
    const said = rig.page.texts.length
    const pictures = rig.page.units(1).length
    rig.ask({ t: 'pause', ...STREAM, cmd: 6 })
    await rig.run(500)
    expect(rig.page.texts).toHaveLength(said)
    expect(rig.page.units(1)).toHaveLength(pictures)
  })

  it('on live pictures both are refused, and the pictures go on', async () => {
    const rig = new RecordedRig(undefined, { carrier })
    rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW))
    rig.openAt(AT)
    await rig.run(500)
    rig.ask({ t: 'goLive', ...STREAM })
    await rig.run(1_000)
    const runs = rig.runs().length
    rig.ask({ t: 'pause', ...STREAM })
    rig.ask({ t: 'resume', ...STREAM })
    await rig.run(500)
    const refused = rig.said('refused').map(({ command, reason }) => [command, reason])
    expect(refused).toEqual([
      ['pause', 'command-unsupported'],
      ['resume', 'command-unsupported'],
    ])
    expect(rig.runs()).toHaveLength(runs)
    const pictures = rig.page.units(1).length
    await rig.run(500)
    expect(rig.page.units(1).length).toBeGreaterThan(pictures)
  })
})
