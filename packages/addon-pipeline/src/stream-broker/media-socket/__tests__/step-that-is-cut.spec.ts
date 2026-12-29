/**
 * A stream with automatic quality that ends while a better step is being opened, on real connections:
 * whoever ended it, no source stays open (D1316).
 */
import type { MediaCarrierKind } from '../../media-session/index.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttachableBroker } from '../../stream-broker/gop-attach/attachable-broker.js'
import type { GopAttachHandle } from '../../stream-broker/gop-attach/gop-attachment.js'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { type MediaClient, SocketRig } from './fixtures/socket-rig.js'

const CAMERA = 101
const slotOf = (profile: 'high' | 'low') => ({
  ...{ deviceId: CAMERA, profile, sourceCamStreamId: profile },
  ...{ brokerId: `${String(CAMERA)}/${profile}`, status: 'streaming' as const },
})

describe.each<MediaCarrierKind>(['web-socket', 'data-channel'])('on a %s', (carrier) => {
  let rig: SocketRig
  let client: MediaClient
  /** The source of the better step is there. */
  let arrives = (): void => {}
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
    vi.mocked(slots).mockResolvedValue([slotOf('high'), slotOf('low')])
    vi.mocked(brokerOf).mockImplementation((_camera, id) =>
      id === 'low'
        ? Promise.resolve(broker)
        : new Promise((resolve) => {
            arrives = () => resolve(broker)
          }),
    )
    client = await rig.dial()
    client.page.say({ ...openLive(1, CAMERA), profile: 'auto' })
    await vi.waitFor(() => expect(brokerOf).toHaveBeenCalledWith(CAMERA, 'high'), 8_000)
  })
  afterEach(async () => {
    await rig.stop()
  })

  const nothingStays = async (): Promise<void> => {
    arrives()
    await vi.waitFor(() => expect(rig.watching(CAMERA)).toBe(0))
    await new Promise((done) => setTimeout(done, 100))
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
    await vi.waitFor(() =>
      expect(client.page.said('ended')).toMatchObject([{ reason: 'source-lost' }]),
    )
    await nothingStays()
    expect(client.page.said('profile')).toEqual([])
  })
})
