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
  disconnectAll: () => Promise<void>
}

/**
 * The real provider class with only its collaborators faked: `Object.create`
 * skips the constructor, so the fields it would set are set here, and the
 * reader is the provider's OWN (`createChannelReader`) on a faked ISAPI client.
 */
function makeSubject() {
  const listChannels = vi.fn<() => Promise<readonly HikvisionStreamingChannel[]>>()
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }
  const credentials = { missing: false }
  const subject: CatalogSubject = Object.create(HikvisionCamera.prototype)
  Object.assign(subject, {
    id: 587,
    ctx: { logger },
    published: new Map(),
    config: { get: () => undefined },
    ensureClient: () => ({ listChannels }),
    alarmReconnectTimer: null,
    alarmController: null,
    motionInactiveTimers: new Map(),
    lastMotionAt: new Map(),
    isapi: null,
    markOnline: () => undefined,
  })
  Object.defineProperty(subject, 'needsCredentials', { get: () => credentials.missing })
  subject.channelReader = HikvisionCamera.prototype['createChannelReader'].call(subject)
  return { subject, listChannels, logger, credentials }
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

  it('offline at boot the catalog is the synthetic pair at once, and the real channels replace it within a minute', async () => {
    const { subject, listChannels } = makeSubject()
    listChannels.mockRejectedValue(new Error('fetch failed'))
    const boot = await subject.buildStreamCatalog()
    expect(boot.map((d) => d.camStreamId)).toEqual(['native:main', 'native:sub'])

    listChannels.mockResolvedValue(REAL)
    vi.setSystemTime(5_000_000 + 61_000)
    const recovered = await subject.buildStreamCatalog()
    expect(recovered.map((d) => d.camStreamId)).toEqual([
      'native:main',
      'native:sub',
      'native:slot-3',
    ])
  })

  it('a password fixed inside the back-off window reads at once', async () => {
    const { subject, listChannels, credentials } = makeSubject()
    listChannels.mockRejectedValueOnce(new Error('hikvision-isapi GET /x → HTTP 401'))
    await subject.buildStreamCatalog()

    listChannels.mockResolvedValue(REAL)
    vi.setSystemTime(5_000_000 + 2_000)
    await subject.disconnectAll() // what applySettingsPatch does on a credentials change
    const fixed = await subject.buildStreamCatalog()
    expect(fixed).toHaveLength(3)
    expect(credentials.missing).toBe(false)
  })

  it('a host change never serves the old camera channels', async () => {
    const { subject, listChannels } = makeSubject()
    listChannels.mockResolvedValueOnce(REAL)
    await subject.buildStreamCatalog()

    await subject.disconnectAll()
    listChannels.mockRejectedValue(new Error('fetch failed')) // the NEW host is unreachable
    vi.setSystemTime(5_000_000 + 1_000)
    const after = await subject.buildStreamCatalog()
    expect(after.map((d) => d.camStreamId)).toEqual(['native:main', 'native:sub'])
  })

  it('a camera that needs credentials serves no old channels', async () => {
    const { subject, listChannels, credentials } = makeSubject()
    listChannels.mockResolvedValueOnce(REAL)
    await subject.buildStreamCatalog()

    credentials.missing = true
    listChannels.mockRejectedValue(new Error('credentials missing'))
    vi.setSystemTime(5_000_000 + 60_000)
    const after = await subject.buildStreamCatalog()
    expect(after.map((d) => d.camStreamId)).toEqual(['native:main', 'native:sub'])
  })
})
