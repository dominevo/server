/**
 * A delivery that outlives its bound says so, and its log line names the
 * device and the target — not "This operation was aborted" with no tags.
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
      attachments: { mediaTypes: [], mode: 'url', max: 0 },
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

describe('a delivery timeout', () => {
  it('reads as timed out and its warn carries deviceId and target id', async () => {
    vi.useFakeTimers()
    // A fetch that never answers; like the real one it rejects with the abort reason.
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
      notification: { title: 't', body: 'b', format: 'text', priority: 3, deviceId: 615 },
    })
    await vi.advanceTimersByTimeAsync(DEFAULT_OUTPUT_TIMEOUT_MS)
    const result = await pending

    expect(result.success).toBe(false)
    expect(result.error).toBe(`request failed: timed out after ${DEFAULT_OUTPUT_TIMEOUT_MS} ms`)
    const warn = lines.find((l) => l.message === 'request failed')
    expect(warn?.extras?.tags).toEqual({ deviceId: 615 })
    expect(warn?.extras?.meta).toMatchObject({
      kind: 'hook',
      targetId: 'hook-1',
    })
  })
})
