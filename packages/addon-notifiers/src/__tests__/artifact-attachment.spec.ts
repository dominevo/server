/**
 * An attachment that names a hub artifact: a bytes target reads the body by id (no HTTP fetch of
 * any URL), a url target gets a minted link, a body that is gone drops the attachment on the record
 * and a store that cannot deliver fails the send so the outbox retries it (planning#1404).
 */
import type { IScopedLogger, LogExtras, PreparedAttachment, TargetKind } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { HttpNotifierAdapter } from '../adapters/adapter.js'
import {
  type ArtifactSource,
  ArtifactGoneError,
  ArtifactNoEndpointError,
  ArtifactUnavailableError,
} from '../artifact-source.js'
import { createNotificationOutputProvider, type HttpSender } from '../provider.js'
import { TargetStore } from '../target-store.js'
import { makeNotifiersRecords } from './fake-records.js'

const ART = `art_${'A'.repeat(22)}`

interface Line {
  readonly message: string
  readonly extras: LogExtras | undefined
}

function capturing(lines: Line[]): IScopedLogger {
  const push = (message: string, extras?: LogExtras): void => {
    lines.push({ message, extras })
  }
  const logger: IScopedLogger = {
    debug: push,
    info: push,
    warn: push,
    error: push,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const descriptor = (mode: 'url' | 'bytes' | 'both'): TargetKind => ({
  kind: 'hook',
  label: 'hook',
  icon: 'bell',
  addonId: 'notifiers',
  configSchema: { sections: [] },
  supportsDiscovery: false,
  caps: {
    attachments: { mediaTypes: ['image'], mode, max: 2, maxBytes: 100 },
    actions: 0,
    levels: [{ id: 'normal', label: 'Normal', ordinal: 3 }],
    format: ['text'],
    clickUrl: false,
    sound: false,
    ttl: false,
    bodyMaxLen: 1000,
  },
})

const okSender: HttpSender = async () => ({
  ok: true,
  status: 200,
  statusText: 'OK',
  text: async () => '',
})

async function run(mode: 'url' | 'bytes' | 'both', source: ArtifactSource | undefined) {
  const d = descriptor(mode)
  const seen: PreparedAttachment[][] = []
  const adapter: HttpNotifierAdapter = {
    descriptor: d,
    destinationKeys: ['url'],
    buildRequest: (_config, prepared) => {
      seen.push([...prepared.attachments])
      return {
        url: 'https://example.test/hook',
        method: 'POST',
        body: { kind: 'json', value: {} },
      }
    },
  }
  const store = TargetStore.of((await makeNotifiersRecords([d])).records, [d])
  await store.upsert({
    id: 't1',
    name: 't',
    kind: 'hook',
    addonId: 'notifiers',
    enabled: true,
    config: {},
  })
  const lines: Line[] = []
  const fetchAttachment = vi.fn()
  const provider = createNotificationOutputProvider({
    store,
    adapters: [adapter],
    httpSend: okSender,
    fetchAttachment,
    logger: capturing(lines),
    ...(source !== undefined ? { artifactSource: source } : {}),
  })
  const result = await provider.send({
    targetId: 't1',
    notification: {
      body: 'b',
      format: 'text',
      priority: 3,
      deviceId: 615,
      attachments: [{ mediaType: 'image', artifactId: ART }],
    },
  })
  return { result, seen, lines, fetchAttachment }
}

const source = (over: Partial<ArtifactSource> = {}): ArtifactSource => ({
  readBytes: vi.fn(async () => ({ bytes: new Uint8Array([9, 9]), mime: 'image/jpeg' })),
  mintLink: vi.fn(async () => 'https://hub.example/addon/artifacts/t/TICKET'),
  ...over,
})

describe('an attachment by artifact id', () => {
  it('a bytes target reads the body by id and fetches no URL', async () => {
    const s = source()
    const { result, seen, fetchAttachment } = await run('bytes', s)
    expect(result.success).toBe(true)
    expect(s.readBytes).toHaveBeenCalledWith(ART, 100)
    expect(seen[0]![0]!.bytes).toEqual(new Uint8Array([9, 9]))
    expect(seen[0]![0]!.mime).toBe('image/jpeg')
    expect(fetchAttachment).not.toHaveBeenCalled()
  })

  it.each([
    'url',
    'both',
  ] as const)('a %s target gets a minted link, no bytes read', async (mode) => {
    const s = source()
    const { result, seen } = await run(mode, s)
    expect(result.success).toBe(true)
    expect(s.mintLink).toHaveBeenCalledWith(ART)
    expect(s.readBytes).not.toHaveBeenCalled()
    expect(seen[0]![0]!.url).toBe('https://hub.example/addon/artifacts/t/TICKET')
  })

  it('a gone artifact drops the attachment, sends the rest and logs it with the device', async () => {
    const s = source({
      readBytes: vi.fn(async () => {
        throw new ArtifactGoneError(ART)
      }),
    })
    const { result, seen, lines } = await run('bytes', s)
    expect(result.success).toBe(true)
    expect(seen[0]).toEqual([])
    const warn = lines.find((l) => l.message.includes('the artifact is gone'))
    expect(warn?.extras?.tags).toEqual({ deviceId: 615 })
    expect(warn?.extras?.meta).toMatchObject({ artifactId: ART, targetId: 't1' })
  })

  it('a url target whose hub has no public endpoint drops the attachment, sends the text and logs the reason', async () => {
    const s = source({
      mintLink: vi.fn(async () => {
        throw new ArtifactNoEndpointError(ART)
      }),
    })
    const { result, seen, lines } = await run('url', s)
    expect(result.success).toBe(true)
    expect(seen[0]).toEqual([])
    const warn = lines.find((l) => l.message.includes('no public endpoint'))
    expect(warn?.extras?.tags).toEqual({ deviceId: 615 })
    expect(warn?.extras?.meta).toMatchObject({ artifactId: ART, targetId: 't1' })
  })

  it('a store that cannot deliver fails the send, names no URL and tags the device', async () => {
    const s = source({
      readBytes: vi.fn(async () => {
        throw new ArtifactUnavailableError(ART, 'the artifact store could not serve the body')
      }),
    })
    const { result, seen, lines } = await run('bytes', s)
    expect(result.success).toBe(false)
    expect(result.error).toContain('hub artifact')
    expect(seen).toEqual([])
    expect(lines.find((l) => l.message === 'attachment fetch failed')?.extras?.tags).toEqual({
      deviceId: 615,
    })
  })

  it('a provider with no artifact reader drops the attachment by name', async () => {
    const { result, seen, lines } = await run('bytes', undefined)
    expect(result.success).toBe(true)
    expect(seen[0]).toEqual([])
    expect(lines.some((l) => l.message.includes('no artifact reader'))).toBe(true)
  })
})
