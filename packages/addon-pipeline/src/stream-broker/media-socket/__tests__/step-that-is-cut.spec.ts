/**
 * A stream with automatic quality that ends while a better step is being opened, on real connections:
 * whoever ended it, no source stays open and no other step is tried (D1316).
 */
import type { MediaCarrierKind } from '../../media-session/index.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttachableBroker } from '../../stream-broker/gop-attach/attachable-broker.js'
import type { GopAttachHandle } from '../../stream-broker/gop-attach/gop-attachment.js'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { type MediaClient, SocketRig } from './fixtures/socket-rig.js'

const CAMERA = 101
/** What the other end sees travels on a real connection: a busy machine may take over a second. */
const REAL_LINK_MS = 8_000
const slotOf = (profile: 'high' | 'mid' | 'low') => ({
  ...{ deviceId: CAMERA, profile, sourceCamStreamId: profile },
  ...{ brokerId: `${String(CAMERA)}/${profile}`, status: 'streaming' as const },
})

describe.each<MediaCarrierKind>(['web-socket', 'data-channel'])('on a %s', (carrier) => {
  let rig: SocketRig
  let client: MediaClient
  /** The source of the better step is there. */
  let arrives = (): void => {}
  /** It cannot be had after all. */
  let fails = (): void => {}
  /** Everything that was ever attached to the camera, to look at it or to show it. */
  let handles: GopAttachHandle[] = []

  beforeEach(async () => {
    rig = await new SocketRig(carrier).start()
    // Little, so that one probe proves it however busy the machine is.
    rig.rungKbps = 300
    const { slots, broker: brokerOf } = rig.sources
    handles = []
    const camera = await brokerOf(CAMERA, 'low')
    if (camera === null) throw new Error('no camera')
    const broker: AttachableBroker = {
      getStats: () => camera.getStats(),
      onSdpParameterSets: (told) => camera.onSdpParameterSets(told),
      attachFromCurrentGop: (handlers, attribution) => {
        const handle = camera.attachFromCurrentGop(handlers, attribution)
        handles.push(handle)
        return handle
      },
    }
    vi.mocked(slots).mockResolvedValue([slotOf('high'), slotOf('mid'), slotOf('low')])
    vi.mocked(brokerOf).mockImplementation((_camera, id) =>
      id === 'high'
        ? new Promise((resolve, reject) => {
            arrives = () => resolve(broker)
            fails = () => reject(new Error('the camera hung up'))
          })
        : Promise.resolve(broker),
    )
    client = await rig.dial()
    client.page.say({ ...openLive(1, CAMERA), profile: 'auto' })
    await vi.waitFor(() => expect(brokerOf).toHaveBeenCalledWith(CAMERA, 'high'), REAL_LINK_MS)
  })
  afterEach(async () => {
    await rig.stop()
  })

  const nothingStays = async (settles = arrives): Promise<void> => {
    await vi.waitFor(() => expect(rig.watching(CAMERA)).toBe(0), REAL_LINK_MS)
    settles()
    await new Promise((done) => setTimeout(done, 100))
    expect(rig.sources.broker).not.toHaveBeenCalledWith(CAMERA, 'mid')
    expect(rig.cameras).toHaveLength(1)
    expect(handles.map(({ phase }) => phase).filter((phase) => phase !== 'closed')).toEqual([])
    expect(rig.lines('media stream ended')).toHaveLength(1)
  }

  it('the person may not see the camera any more', async () => {
    expect(rig.plane?.mediaReach?.end(client.connectionId, 'access-changed')).toBe(true)
    await nothingStays()
  })

  it('the camera is removed', async () => {
    vi.mocked(rig.sources.slots).mockResolvedValue([])
    rig.cameras[0]?.brokerStops()
    await vi.waitFor(
      () => expect(client.page.said('ended')).toMatchObject([{ reason: 'source-lost' }]),
      REAL_LINK_MS,
    )
    await nothingStays()
    expect(client.page.said('profile')).toEqual([])
  })
  it.each([
    ['the viewer left', () => client.leave()],
    [
      'the person may not see the camera any more',
      () => rig.plane?.mediaReach?.end(client.connectionId, 'access-changed'),
    ],
    ['the page closed the stream', () => client.page.say({ t: 'close', stream: 1 })],
  ])('%s, and then the better step fails: the next one is not tried', async (_who, ends) => {
    ends()
    await nothingStays(fails)
    // It is no step of a stream any more.
    const refused = 'media stream: automatic quality stays, the step cannot be had'
    expect(rig.lines(refused)).toEqual([])
  })
})
