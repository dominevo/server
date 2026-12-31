/**
 * The values of a camera, through the plane as it is served (planning#1769): the bus the plane was
 * given is the one a live stream of a real connection hears its tracked frames on.
 *
 * Disarm (each was run): `values` not handed to the connections in `serve-media-socket.ts`, or not
 * handed to the session in `media-connections.ts` -> every row below.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SocketRig } from './fixtures/socket-rig.js'

describe.each([
  'web-socket',
  'data-channel',
] as const)('the values of a camera over a %s', (carrier) => {
  let rig: SocketRig

  beforeEach(async () => {
    rig = await new SocketRig(carrier).start()
  })

  afterEach(async () => {
    await rig.stop()
  })

  it('subscribes to the bus of the plane while a live stream runs, and no longer', async () => {
    expect(rig.tracked.held).toBe(0)
    const client = await rig.dial()
    expect(rig.tracked.held).toBe(0)

    client.open(1, 101)
    await vi.waitFor(() => expect(client.page.said('run')).toHaveLength(1))
    expect([rig.tracked.subscribed, rig.tracked.held]).toEqual([1, 1])

    client.leave()
    await vi.waitFor(() => expect(rig.tracked.held).toBe(0))
  })

  it('writes the offset of the tracked frames of the camera that is watched when its stream ends', async () => {
    const client = await rig.dial()
    client.open(1, 101)
    await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(8))

    rig.tracked.tracked(101, { capturedAt: Date.now() - 150, runnerNodeId: 'agent-7' })
    rig.tracked.tracked(102, { capturedAt: Date.now() - 150, runnerNodeId: 'agent-7' })
    client.leave()

    await vi.waitFor(() => expect(rig.lines('media stream value offset')).toHaveLength(1))
    expect(rig.lines('media stream value offset')).toMatchObject([
      { deviceId: 101, meta: { stream: 1, run: 1, runnerNodeId: 'agent-7', values: 1 } },
    ])
    expect(rig.lines('media value feed closed')).toMatchObject([
      { meta: { subscriptions: 1, delivered: 2, used: 1 } },
    ])
  })
})
