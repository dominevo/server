import type {
  AddonDataPlaneHandle,
  AddonDataPlaneServeOptions,
  IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import { JpegFramePlane } from '../jpeg-frame-plane.js'
import { serveWatchLive, type WatchLiveManagerPort } from '../serve-watch-live.js'

function logger(): IScopedLogger {
  const l = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
  } as unknown as IScopedLogger
  return l
}

function manager(): WatchLiveManagerPort & { tally: (() => ReadonlyMap<number, number>) | null } {
  const m = {
    tally: null as (() => ReadonlyMap<number, number>) | null,
    acquireJpegFrames: async () => ({ pipelineKey: 'k', plane: new JpegFramePlane() }),
    releaseEgressTranscode: async () => undefined,
    setWatchViewerCounts(counts: (() => ReadonlyMap<number, number>) | null) {
      m.tally = counts
    },
  }
  return m
}

describe('serveWatchLive', () => {
  it('serves a viewer plane gated on live media, reachable by a device credential', async () => {
    const serve = vi.fn<(input: AddonDataPlaneServeOptions) => Promise<AddonDataPlaneHandle>>(
      async (input) => ({
        baseUrl: 'http://127.0.0.1:1',
        prefix: input.prefix,
        dispose: async () => undefined,
      }),
    )
    const m = manager()
    const sessions = await serveWatchLive({
      logger: logger(),
      dataPlane: { serve },
      addonId: 'stream-broker',
      manager: m,
    })
    expect(sessions).not.toBeNull()
    const arg = serve.mock.calls[0]?.[0]
    expect(arg).toMatchObject({
      prefix: 'live',
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'live-media',
    })
    expect(m.tally?.().size).toBe(0)
    await sessions?.dispose()
  })

  it('serves nothing and says so when the host has no data plane', async () => {
    const log = logger()
    const sessions = await serveWatchLive({
      logger: log,
      dataPlane: undefined,
      addonId: 'stream-broker',
      manager: manager(),
    })
    expect(sessions).toBeNull()
    expect(log.warn).toHaveBeenCalled()
  })

  it('clears the tally and the sessions when serving fails', async () => {
    const m = manager()
    const sessions = await serveWatchLive({
      logger: logger(),
      dataPlane: {
        serve: async () => {
          throw new Error('boom')
        },
      },
      addonId: 'stream-broker',
      manager: m,
    })
    expect(sessions).toBeNull()
    expect(m.tally).toBeNull()
  })
})
