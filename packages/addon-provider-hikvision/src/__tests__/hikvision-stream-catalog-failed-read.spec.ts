/**
 * The stream catalog a camera hands the broker does not change because its
 * channel list could not be read (D49, D393). Pins `buildStreamCatalog` of the
 * real provider class against a `/ISAPI/Streaming/channels` that fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HikvisionCamera } from '../hikvision-camera.js'
import type { ChannelListReader } from '../hikvision-channel-reader.js'
import type { HikvisionStreamingChannel } from '../hikvision-isapi-client.js'

function channel(
  id: string,
  slot: number,
  codec: string,
  width: number,
  height: number,
): HikvisionStreamingChannel {
  return {
    id,
    cameraNumber: 1,
    streamSlot: slot,
    enabled: true,
    codec,
    width,
    height,
    maxBitrateKbps: null,
  }
}

const REAL = [
  channel('101', 1, 'H.265', 2560, 1440),
  channel('102', 2, 'H.264', 640, 360),
  channel('103', 3, 'H.265', 1920, 1080),
]

interface CatalogSubject {
  channelReader: ChannelListReader
  buildStreamCatalog: () => Promise<readonly { camStreamId: string }[]>
}

/**
 * The real provider class with only its collaborators faked: `Object.create`
 * skips the constructor, so the fields it would set are set here, and the
 * reader is the provider's OWN (`createChannelReader`) on a faked ISAPI client.
 */
function makeSubject() {
  const listChannels = vi.fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }
  const subject: CatalogSubject = Object.create(HikvisionCamera.prototype)
  Object.assign(subject, {
    id: 587,
    ctx: { logger },
    published: new Map(),
    config: { get: () => undefined },
    ensureClient: () => ({ listChannels }),
  })
  subject.channelReader = HikvisionCamera.prototype['createChannelReader'].call(subject)
  return { subject, listChannels, logger }
}

describe('HikvisionCamera stream catalog on a failed channel read', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps every stream and its codec / resolution when a later read times out', async () => {
    const { subject, listChannels, logger } = makeSubject()
    listChannels.mockResolvedValueOnce(REAL)
    const before = await subject.buildStreamCatalog()

    listChannels.mockRejectedValue(new Error('ISAPI request timeout after 10000ms'))
    vi.setSystemTime(5_060_000)
    const after = await subject.buildStreamCatalog()

    expect(before.map((d) => d.camStreamId)).toEqual(['native:main', 'native:sub', 'native:slot-3'])
    expect(after).toEqual(before)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('listChannels failed'),
      expect.objectContaining({ tags: { deviceId: 587 } }),
    )
  })

  it('with nothing known yet the catalog read FAILS instead of publishing a made-up pair', async () => {
    const { subject, listChannels } = makeSubject()
    listChannels.mockRejectedValueOnce(new Error('fetch failed'))
    await expect(subject.buildStreamCatalog()).rejects.toThrow(/unavailable/)

    listChannels.mockResolvedValue(REAL)
    vi.setSystemTime(5_020_000)
    const recovered = await subject.buildStreamCatalog()
    expect(recovered).toHaveLength(3)
  })
})
