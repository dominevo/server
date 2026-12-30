/**
 * Clips over the real plane (planning#1368): a socket and a data channel of the real stack, a provider
 * behind a real listener, and the wiring the addon gives it.
 */
import { createServer, type Server } from 'node:http'
import { CLIP_STREAM_TRANSPORT_HEADER } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { reachOf, SocketRig } from '../../media-socket/__tests__/fixtures/socket-rig.js'
import { type ClipCapCalls, createClipAccess } from '../../recorded/clip-access.js'
import { PICTURES, PROVIDER } from './fixtures/clip-rig.js'

const ACCEPT = { yes: ['avc1.64000a', 'avc1.64000b'], no: [] }

describe.each(['web-socket', 'data-channel'] as const)('on a real %s', (carrier) => {
  let rig: SocketRig | null = null
  let provider: Server | null = null
  afterEach(async () => {
    await rig?.stop()
    provider?.closeAllConnections()
    provider?.close()
    rig = null
    provider = null
  })

  const start = async () => {
    const listener = createServer((_req, res) => {
      res.writeHead(200, { [CLIP_STREAM_TRANSPORT_HEADER]: 'forward-only' }).end(PICTURES)
    })
    provider = listener
    await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done))
    const address = listener.address()
    const port = typeof address === 'object' ? (address?.port ?? 0) : 0
    const dial = vi.fn<ClipCapCalls['dial']>(async ({ audio }) => ({
      url: `http://127.0.0.1:${String(port)}/ticket`,
      expiresAtMs: Date.now() + 60_000,
      ...{ served: 'low', servedAudio: audio },
    }))
    const readBytes: ClipCapCalls['readBytes'] = async () => ({ base64: '' })
    const options: ClipCapCalls['options'] = async () => ({ rates: [1] })
    const access = createClipAccess({ dial, readBytes, options })
    const clips = { access, ffmpegPath: () => null }
    rig = await new SocketRig(carrier, undefined, undefined, clips).start()
    return { rig, dial }
  }

  const openOf = (camera: number) => ({
    ...openLive(1, camera),
    start: { kind: 'clip', clipId: 'a/b?c=1', provider: PROVIDER, offsetMs: 0 } as const,
    accept: ACCEPT,
  })

  it('plays a clip to its end, and goes live from it', async () => {
    const { rig, dial } = await start()
    const { page } = await rig.dial()
    page.say(openOf(101))
    await vi.waitFor(
      () => expect(page.said('ended')).toMatchObject([{ reason: 'clip-end' }]),
      5_000,
    )
    expect(page.units(1)).toHaveLength(30)
    expect(dial.mock.calls).toMatchObject([
      [{ deviceId: 101, clipId: 'a/b?c=1', provider: PROVIDER, wake: 'authorised' }],
    ])
    expect(rig.sources.admit).not.toHaveBeenCalled()
    expect(rig.sources.broker).not.toHaveBeenCalled()
    page.say({ t: 'goLive', stream: 1 })
    await vi.waitFor(() => expect(page.said('run').at(-1)?.source).toBe('live'), 5_000)
    expect(page.refusals).toEqual([])
    expect(page.said('refused')).toEqual([])
  })

  it('refuses a clip of a camera outside that reach, and asks no provider', async () => {
    const { rig, dial } = await start()
    const { page } = await rig.dial({ reach: { ...reachOf(101), clips: new Set([102]) } })
    page.say(openOf(101))
    await vi.waitFor(() => expect(page.said('refused')).toMatchObject([{ reason: 'not-found' }]))
    expect(dial).not.toHaveBeenCalled()
  })
})
