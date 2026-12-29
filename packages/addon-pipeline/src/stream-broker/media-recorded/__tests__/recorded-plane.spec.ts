/**
 * Recordings over the real plane (planning#1368): a socket and a data channel of the real stack, with
 * the wiring the addon gives it. Without `recordings` in `serveMediaSocket` a start is refused.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { reachOf, SocketRig } from '../../media-socket/__tests__/fixtures/socket-rig.js'
import { HOUR } from './fixtures/recorded-rig.js'
import { demuxFrom, RecordingsModel, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000

describe.each(['web-socket', 'data-channel'] as const)('on a real %s', (carrier) => {
  let rig: SocketRig | null = null
  afterEach(async () => {
    await rig?.stop()
    rig = null
  })

  const start = async (): Promise<{
    readonly rig: SocketRig
    readonly recorder: RecordingsModel
  }> => {
    const recorder = new RecordingsModel(HOUR)
    demuxFrom(recorder)
    const recordings = { access: recorder.access, ffmpegPath: () => null }
    const started = await new SocketRig(carrier, recordings).start()
    rig = started
    return { rig: started, recorder }
  }

  it('starts in a recording, goes live and comes back', async () => {
    const { rig } = await start()
    const { page } = await rig.dial()
    page.say({ ...openLive(1, 101), start: { kind: 'recorded', atMs: AT } })
    await vi.waitFor(() => expect(page.units(1).length).toBeGreaterThan(3))
    expect(rig.sources.admit).not.toHaveBeenCalled()
    expect(rig.sources.broker).not.toHaveBeenCalled()
    page.say({ t: 'goLive', stream: 1 })
    await vi.waitFor(() => expect(page.said('run').at(-1)?.source).toBe('live'))
    page.say({ t: 'seek', stream: 1, atMs: AT + 60_000 })
    await vi.waitFor(() =>
      expect(page.said('run').at(-1)).toMatchObject({ source: 'recorded', run: 3 }),
    )
    expect(rig.cameras[0]?.closed).toBe(true)
    expect(page.refusals).toEqual([])
    expect(page.said('refused')).toEqual([])
  })

  it('refuses a start in the recordings of a camera outside that reach, and reads nothing', async () => {
    const { rig, recorder } = await start()
    const { page } = await rig.dial({ reach: { ...reachOf(101), recordings: new Set([102]) } })
    page.say({ ...openLive(1, 101), start: { kind: 'recorded', atMs: AT } })
    await vi.waitFor(() => expect(page.said('refused')).toMatchObject([{ reason: 'not-found' }]))
    expect(recorder.located).toEqual([])
  })
})
