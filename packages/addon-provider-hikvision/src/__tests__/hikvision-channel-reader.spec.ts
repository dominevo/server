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
import { ChannelListReader, ChannelReadUnavailableError } from '../hikvision-channel-reader.js'
import type { HikvisionStreamingChannel } from '../hikvision-isapi-client.js'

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

  it('backs off on a ladder and reads again once the window has passed', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValue(REAL)
    const { reader, clock } = makeReader(read)

    await expect(reader.read()).rejects.toBeInstanceOf(ChannelReadUnavailableError)
    clock.now += 14_000
    await expect(reader.read()).rejects.toBeInstanceOf(ChannelReadUnavailableError)
    expect(read).toHaveBeenCalledTimes(1)
    clock.now += 2_000 // past the first rung
    await expect(reader.read()).rejects.toBeInstanceOf(ChannelReadUnavailableError)
    expect(read).toHaveBeenCalledTimes(2)
    clock.now += 61_000 // past the second rung
    expect(await reader.read()).toEqual(REAL)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('first start with an unreachable camera: reports unknown (throws), then the real channels appear', async () => {
    const read = vi
      .fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValue(REAL)
    const { reader, clock } = makeReader(read)

    await expect(reader.read()).rejects.toBeInstanceOf(ChannelReadUnavailableError)
    clock.now += 20_000
    expect(await reader.read()).toEqual(REAL)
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
