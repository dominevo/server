/**
 * A failed channel read changes nothing (D49, D393).
 *
 * `/ISAPI/Streaming/channels` timing out used to be answered with a SYNTHETIC
 * main+sub pair that carried no codec and no resolution. The broker took that
 * for the camera's own statement, re-ranked its streams by pixels and moved
 * detection from the main stream to the third one, then moved it back on the
 * next good read: two detection restarts per blip.
 */
import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { ChannelListReader } from '../hikvision-channel-reader.js'
import { type HikvisionStreamingChannel, HikvisionIsapiClient } from '../hikvision-isapi-client.js'

function channel(id: string, slot: number, width: number): HikvisionStreamingChannel {
  return {
    id,
    cameraNumber: 1,
    streamSlot: slot,
    enabled: true,
    codec: 'H.265',
    width,
    height: Math.round((width * 9) / 16),
    maxBitrateKbps: null,
  }
}

const REAL: readonly HikvisionStreamingChannel[] = [
  channel('101', 1, 2560),
  channel('102', 2, 640),
  channel('103', 3, 1920),
]
const SYNTHETIC: readonly HikvisionStreamingChannel[] = [
  { ...channel('101', 1, 0), codec: null, width: null, height: null },
  { ...channel('102', 2, 0), codec: null, width: null, height: null },
]

function makeReader(read: () => Promise<readonly HikvisionStreamingChannel[]>) {
  const clock = { now: 1_000_000 }
  const log = { failed: vi.fn(), served: vi.fn() }
  const reader = new ChannelListReader({
    read,
    unsupportedFallback: () => SYNTHETIC,
    now: () => clock.now,
    onReadFailed: log.failed,
    onServedWithoutReading: log.served,
  })
  return { reader, clock, log }
}

describe('ChannelListReader', () => {
  it('serves the last known channels when a later read fails — never the synthetic pair', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockResolvedValueOnce(REAL)
      .mockRejectedValue(new Error('fetch failed'))
    const { reader, clock } = makeReader(read)

    expect(await reader.read()).toEqual(REAL)
    clock.now += 60_000
    expect(await reader.read()).toEqual(REAL)
  })

  it('does not ask the camera again inside the backoff window, and says so rate limited', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockResolvedValueOnce(REAL)
      .mockRejectedValue(new Error('ISAPI request timeout after 10000ms'))
    const { reader, clock, log } = makeReader(read)
    await reader.read()
    clock.now += 60_000
    await reader.read() // fails, arms the backoff
    expect(read).toHaveBeenCalledTimes(2)
    expect(log.failed).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 5; i += 1) {
      clock.now += 1_000
      expect(await reader.read()).toEqual(REAL)
    }
    expect(read).toHaveBeenCalledTimes(2)
    expect(log.served).toHaveBeenCalledTimes(1)
  })

  it('backs off on a ladder (15 s, then 60 s) and reads again once the window has passed', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockResolvedValueOnce(REAL)
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValue(REAL)
    const { reader, clock } = makeReader(read)

    await reader.read()
    clock.now += 60_000
    await reader.read() // failure 1: next read in 15 s
    clock.now += 14_000
    await reader.read()
    expect(read).toHaveBeenCalledTimes(2)
    clock.now += 2_000
    await reader.read() // failure 2: next read in 60 s
    expect(read).toHaveBeenCalledTimes(3)
    clock.now += 59_000
    await reader.read()
    expect(read).toHaveBeenCalledTimes(3)
    clock.now += 2_000
    expect(await reader.read()).toEqual(REAL)
    expect(read).toHaveBeenCalledTimes(4)
  })

  it('offline at boot: answers the synthetic pair at once (never throws), asks again within 60 s at most, then the real channels replace it', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockRejectedValue(new Error('fetch failed'))
    const { reader, clock } = makeReader(read)

    expect(await reader.read()).toEqual(SYNTHETIC)
    // While nothing is known the wait never grows past 60 s, however long it stays down.
    for (let i = 0; i < 6; i += 1) {
      clock.now += 61_000
      expect(await reader.read()).toEqual(SYNTHETIC)
    }
    expect(read).toHaveBeenCalledTimes(7)

    read.mockResolvedValue(REAL)
    clock.now += 61_000
    expect(await reader.read()).toEqual(REAL)
  })

  it('the synthetic pair of a failed first read is not remembered as the last known channels', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce(REAL)
      .mockRejectedValue(new Error('fetch failed'))
    const { reader, clock } = makeReader(read)
    await reader.read()
    clock.now += 61_000
    await reader.read()
    clock.now += 61_000
    expect(await reader.read()).toEqual(REAL)
  })

  it('reset forgets the cache and the back-off: the next read asks the camera at once', async () => {
    const other = [channel('101', 1, 1280)]
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockResolvedValueOnce(REAL)
      .mockRejectedValueOnce(new Error('HTTP 401'))
      .mockResolvedValue(other)
    const { reader, clock } = makeReader(read)
    await reader.read()
    clock.now += 60_000
    await reader.read() // fails, arms the back-off
    reader.reset()
    clock.now += 1_000 // inside the old window
    expect(await reader.read()).toEqual(other)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('after a reset a failed read serves nothing of the previous camera', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockResolvedValueOnce(REAL)
      .mockRejectedValue(new Error('fetch failed'))
    const { reader } = makeReader(read)
    await reader.read()
    reader.reset()
    expect(await reader.read()).toEqual(SYNTHETIC)
  })

  it('a read in flight during a reset does not refill the cache', async () => {
    let release: (value: readonly HikvisionStreamingChannel[]) => void = () => undefined
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockImplementationOnce(
        () =>
          new Promise<readonly HikvisionStreamingChannel[]>((resolve) => {
            release = resolve
          }),
      )
      .mockRejectedValue(new Error('fetch failed'))
    const { reader, clock } = makeReader(read)
    const inFlight = reader.read()
    reader.reset()
    release(REAL) // the OLD camera answers after the reset
    await inFlight
    clock.now += 61_000
    expect(await reader.read()).toEqual(SYNTHETIC)
  })

  it('a camera that does not have the endpoint (HTTP 404) still gets the synthetic pair', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockRejectedValue(new Error('hikvision-isapi GET /ISAPI/Streaming/channels → HTTP 404'))
    const { reader } = makeReader(read)
    expect(await reader.read()).toEqual(SYNTHETIC)
  })

  it('an empty answer from a working camera still gets the synthetic pair', async () => {
    const { reader } = makeReader(async () => [])
    expect(await reader.read()).toEqual(SYNTHETIC)
  })

  it('a real change in the camera channels is taken over (stream reconfigured)', async () => {
    const reconfigured = [channel('101', 1, 3840), channel('102', 2, 640)]
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockResolvedValueOnce(REAL)
      .mockResolvedValueOnce(reconfigured)
    const { reader } = makeReader(read)
    await reader.read()
    expect(await reader.read()).toEqual(reconfigured)
  })
})

function makeClient(status: number): HikvisionIsapiClient {
  const logger: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const client = new HikvisionIsapiClient(
    { host: '192.0.2.10', port: 80, https: false, username: 'u', password: 'p' },
    logger,
  )
  vi.spyOn(client, 'request').mockResolvedValue(new Response('', { status }))
  return client
}

describe('the client error the reader classifies', () => {
  it('carries the status in the message format the reader matches (404 = not supported)', async () => {
    const client = makeClient(404)
    const { reader, log } = makeReader(() => client.listChannels())
    expect(await reader.read()).toEqual(SYNTHETIC)
    expect(log.failed).not.toHaveBeenCalled()
  })

  it('a 500 is a failed read, not an unsupported endpoint', async () => {
    const client = makeClient(500)
    const { reader, log } = makeReader(() => client.listChannels())
    await reader.read()
    expect(log.failed).toHaveBeenCalledTimes(1)
  })
})
