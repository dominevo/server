/**
 * A `live` attachment is a watch-only page: never fetched, and carried by no notifier channel but
 * the personal-device push. Every other kind drops it silently (a skip, not a failure).
 */
import {
  type IScopedLogger,
  type LogExtras,
  type Notification,
  type TargetKind,
  prepareNotification,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { HttpNotifierAdapter, HttpRequestPlan, NotifierAdapter } from '../adapters/adapter.js'
import { buildNotifierAdapters } from '../adapters/registry.js'
import { createNotificationOutputProvider, type HttpSender } from '../provider.js'
import { TargetStore } from '../target-store.js'
import { makeNotifiersRecords } from './fake-records.js'

const LIVE_URL = 'https://hub.test/live/cam-1'
const IMAGE_URL = 'https://hub.test/snap.jpg'
const WITH_LIVE: Notification = {
  body: 'Movement',
  format: 'text',
  priority: 3,
  attachments: [
    { mediaType: 'live', url: LIVE_URL },
    { mediaType: 'image', url: IMAGE_URL },
  ],
}

describe('live attachment, every registered notifier kind', () => {
  for (const adapter of buildNotifierAdapters()) {
    const { kind, caps } = adapter.descriptor
    it(`${kind} does not declare live, drops it, keeps the image, never asks for a fetch`, () => {
      expect(caps.attachments.mediaTypes).not.toContain('live')
      const prepared = prepareNotification(caps, WITH_LIVE)
      expect(prepared.attachments.map((a) => a.mediaType)).not.toContain('live')
      expect(prepared.attachments.some((a) => a.url === LIVE_URL)).toBe(false)
      expect(prepared.renderedAs.dropped).toContain('attachment:live')
      if (caps.attachments.mediaTypes.includes('image') && caps.attachments.max > 0) {
        expect(prepared.attachments.map((a) => a.mediaType)).toEqual(['image'])
      }
    })
  }
})

/** A logger that records only `debug`; every other level and the child factories are inert. */
function typedLogger(debug: (message: string, extras?: LogExtras) => void): IScopedLogger {
  const noop = (): void => undefined
  const logger: IScopedLogger = {
    debug,
    info: noop,
    warn: noop,
    error: noop,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

describe('live attachment through the provider', () => {
  const descriptor = (
    kind: string,
    mediaTypes: TargetKind['caps']['attachments']['mediaTypes'],
  ): TargetKind => ({
    kind,
    label: kind,
    icon: 'bell',
    addonId: 'notifiers',
    configSchema: { sections: [] },
    supportsDiscovery: false,
    caps: {
      attachments: { mediaTypes, mode: 'bytes', max: 1 },
      actions: 0,
      levels: [{ id: 'normal', label: 'Normal', ordinal: 3 }],
      format: ['text'],
      clickUrl: false,
      sound: false,
      ttl: false,
      bodyMaxLen: 1000,
    },
  })
  const adapterOf = (
    d: TargetKind,
    seen: (plan: HttpRequestPlan) => void,
  ): HttpNotifierAdapter => ({
    descriptor: d,
    destinationKeys: ['url'],
    buildRequest: (_config, prepared) => {
      const plan: HttpRequestPlan = {
        url: 'https://example.test/hook',
        method: 'POST',
        body: {
          kind: 'json',
          value: { attachments: prepared.attachments.map((a) => a.mediaType) },
        },
      }
      seen(plan)
      return plan
    },
  })
  const okSender: HttpSender = async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => '',
  })

  async function run(d: TargetKind, logger?: IScopedLogger) {
    const fetchAttachment = vi.fn(async (url: string) => ({
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'image/jpeg',
      name: url,
    }))
    const plans: HttpRequestPlan[] = []
    const adapters: readonly NotifierAdapter[] = [adapterOf(d, (p) => plans.push(p))]
    const world = await makeNotifiersRecords([d])
    const store = TargetStore.of(world.records, [d])
    await store.upsert({
      id: 't1',
      name: 't',
      kind: d.kind,
      addonId: 'notifiers',
      enabled: true,
      config: {},
    })
    const provider = createNotificationOutputProvider({
      store,
      adapters,
      httpSend: okSender,
      fetchAttachment,
      ...(logger !== undefined ? { logger } : {}),
    })
    const result = await provider.send({ targetId: 't1', notification: WITH_LIVE })
    return { result, fetchAttachment, plans }
  }

  it('a kind that does not declare live: skip, success, image fetched but the live page is not, logged once at debug with the channel', async () => {
    const debug = vi.fn()
    const logger = typedLogger(debug)
    const { result, fetchAttachment } = await run(descriptor('plain', ['image']), logger)
    expect(result.success).toBe(true)
    // A dropped live page is not "sent": only the image counts.
    expect(result.renderedAs?.attachmentsSent).toBe(1)
    expect(fetchAttachment.mock.calls.map((c) => c[0])).toEqual([IMAGE_URL])
    const liveLogs = debug.mock.calls.filter((c) =>
      String(c[0]).includes('live attachment skipped'),
    )
    expect(liveLogs).toHaveLength(1)
    expect(liveLogs[0]?.[1]).toMatchObject({ meta: { channel: 'plain' } })
  })

  it('even a kind that declares live in bytes mode never fetches the page and keeps the image', async () => {
    const { result, fetchAttachment } = await run(descriptor('liveaware', ['image', 'live']))
    expect(result.success).toBe(true)
    expect(fetchAttachment.mock.calls.map((c) => c[0])).toEqual([IMAGE_URL])
    expect(result.renderedAs?.attachmentsSent).toBe(2)
  })
})
