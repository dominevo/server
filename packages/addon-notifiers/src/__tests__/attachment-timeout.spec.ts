/**
 * An attachment fetch that outlives its bound says what it waited for, how
 * long, and that the notification did not go out — never a bare
 * "This operation was aborted", and never without the deviceId tag.
 */
import type { IScopedLogger, LogExtras, Target } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NotifierAdapter } from '../adapters/adapter.js'
import { DEFAULT_OUTPUT_TIMEOUT_MS } from '../http.js'
import { createNotificationOutputProvider } from '../provider.js'
import { TargetStore } from '../target-store.js'
import { makeNotifiersRecords } from './fake-records.js'

interface LoggedLine {
  readonly message: string
  readonly extras: LogExtras | undefined
}

function capturingLogger(lines: LoggedLine[]): IScopedLogger {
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

const adapter: NotifierAdapter = {
  descriptor: {
    kind: 'hook',
    label: 'Hook',
    icon: 'bell',
    addonId: 'notifiers',
    configSchema: { sections: [] },
    supportsDiscovery: false,
    caps: {
      attachments: { mediaTypes: ['image'], mode: 'bytes', max: 1 },
      actions: 0,
      levels: [],
      format: ['text'],
      clickUrl: false,
      sound: false,
      ttl: false,
      bodyMaxLen: 1000,
    },
  },
  destinationKeys: ['url'],
  buildRequest: () => ({
    url: 'https://lan.example/hook',
    body: { kind: 'json', value: {} },
  }),
}

const TARGET: Target = {
  id: 'hook-1',
  name: 'Hook',
  kind: 'hook',
  addonId: 'notifiers',
  enabled: true,
  config: {},
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('an attachment fetch timeout', () => {
  it('names the attachment wait, tags the device and says the notification was not sent', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        }),
    )
    const lines: LoggedLine[] = []
    const descriptors = [adapter.descriptor]
    const store = TargetStore.of((await makeNotifiersRecords(descriptors)).records, descriptors)
    const provider = createNotificationOutputProvider({
      store,
      adapters: [adapter],
      logger: capturingLogger(lines),
    })
    await store.upsert(TARGET)

    const pending = provider.send({
      targetId: 'hook-1',
      notification: {
        title: 't',
        body: 'b',
        format: 'text',
        priority: 3,
        deviceId: 615,
        attachments: [
          {
            mediaType: 'image',
            url: 'https://u:PW@hub.example:4443/media/SHORTTOK/a.b.c/snap.jpg?token=SECRET#FRAG',
          },
        ],
      },
    })
    await vi.advanceTimersByTimeAsync(DEFAULT_OUTPUT_TIMEOUT_MS)
    const result = await pending

    expect(result.success).toBe(false)
    expect(result.error).toBe(
      `attachment fetch failed: image from hub.example:4443/…/*.jpg timed out after ${DEFAULT_OUTPUT_TIMEOUT_MS} ms`,
    )
    const warn = lines.find((l) => l.message === 'attachment fetch failed')
    expect(warn?.extras?.tags).toEqual({ deviceId: 615 })
    expect(warn?.extras?.meta).toMatchObject({
      kind: 'hook',
      targetId: 'hook-1',
      mediaType: 'image',
      sent: false,
    })
    const seen = JSON.stringify([result, warn])
    for (const secret of ['SECRET', 'PW', 'SHORTTOK', 'a.b.c', 'FRAG']) {
      expect(seen).not.toContain(secret)
    }
  })
})

describe('an attachment fetch HTTP failure', () => {
  it('reads one attachment fetch failed, not a doubled phrase', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404, statusText: 'Not Found' }))
    const descriptors = [adapter.descriptor]
    const store = TargetStore.of((await makeNotifiersRecords(descriptors)).records, descriptors)
    const provider = createNotificationOutputProvider({
      store,
      adapters: [adapter],
      logger: capturingLogger([]),
    })
    await store.upsert(TARGET)
    const result = await provider.send({
      targetId: 'hook-1',
      notification: {
        title: 't',
        body: 'b',
        format: 'text',
        priority: 3,
        deviceId: 615,
        attachments: [{ mediaType: 'image', url: 'https://hub.example/x/snap.jpg' }],
      },
    })
    expect(result.error).toBe(
      'attachment fetch failed: image from hub.example/…/*.jpg failed: HTTP 404 Not Found',
    )
  })
})
