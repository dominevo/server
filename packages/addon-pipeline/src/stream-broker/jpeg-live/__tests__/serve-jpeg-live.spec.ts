import type {
  DataPlaneHandler,
  IScopedLogger,
  JpegLiveGrant,
  JpegLiveGrantRequest,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import {
  createJpegSecretProvider,
  serveJpegLive,
  type JpegLiveManagerPort,
  type JpegSecretState,
} from '../serve-jpeg-live.js'

function logger(): IScopedLogger {
  const log: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log
}

function memoryState(initial = '', persists = true): JpegSecretState & { writes: number } {
  let value = initial
  const state = {
    writes: 0,
    get: async () => value,
    set: async (next: string) => {
      state.writes += 1
      if (persists) value = next
    },
  }
  return state
}

describe('the jpeg signing secret', () => {
  it('is minted ONCE and the same value is read back on the next boot', async () => {
    const state = memoryState()
    const first = await createJpegSecretProvider(state, logger())()
    expect(first).not.toBeNull()
    const again = await createJpegSecretProvider(state, logger())()
    expect(again).toBe(first)
    expect(state.writes).toBe(1)
  })

  it('is null when the store did not take the write, and never cached', async () => {
    const state = memoryState('', false)
    const provider = createJpegSecretProvider(state, logger())
    expect(await provider()).toBeNull()
    expect(await provider()).toBeNull()
    expect(state.writes).toBe(2)
  })
})

describe('the jpeg signing secret — concurrent first calls', () => {
  it('share ONE mint, not one each', async () => {
    let value = ''
    let writes = 0
    const state: JpegSecretState = {
      get: async () => {
        await new Promise((r) => setTimeout(r, 5))
        return value
      },
      set: async (next) => {
        writes += 1
        await new Promise((r) => setTimeout(r, 5))
        value = next
      },
    }
    const provider = createJpegSecretProvider(state, logger())
    const results = await Promise.all([provider(), provider(), provider()])
    expect(writes).toBe(1)
    expect(new Set(results).size).toBe(1)
    expect(results[0]).not.toBeNull()
  })
})

describe('serveJpegLive', () => {
  function manager() {
    let minter: ((input: JpegLiveGrantRequest) => Promise<JpegLiveGrant>) | null = null
    const port: JpegLiveManagerPort = {
      acquireJpegFrames: vi.fn(),
      releaseEgressTranscode: vi.fn(async () => undefined),
      setJpegLiveGrantMinter: (mint) => {
        minter = mint
      },
    }
    return { port, minter: () => minter }
  }

  it('serves a PUBLIC `jpeg` plane and arms a minter whose links that plane accepts', async () => {
    const m = manager()
    let served: { prefix: string; access: string; handler: DataPlaneHandler } | null = null
    const live = await serveJpegLive({
      logger: logger(),
      dataPlane: {
        serve: async (input) => {
          served = input
          return {
            baseUrl: 'http://127.0.0.1:0',
            prefix: input.prefix,
            dispose: async () => undefined,
          }
        },
      },
      addonId: 'stream-broker',
      secretState: memoryState(),
      manager: m.port,
    })
    expect(live).not.toBeNull()
    expect(served).toMatchObject({ prefix: 'jpeg', access: 'public' })
    const mint = m.minter()
    expect(mint).not.toBeNull()
    const grant = await mint?.({ deviceId: 7, slot: 'low', width: 320, fps: 2 })
    expect(grant?.url.startsWith('/addon/stream-broker/jpeg/7.jpg?')).toBe(true)
  })

  it('leaves no minter behind when the host has no data plane', async () => {
    const m = manager()
    const live = await serveJpegLive({
      logger: logger(),
      dataPlane: undefined,
      addonId: 'stream-broker',
      secretState: memoryState(),
      manager: m.port,
    })
    expect(live).toBeNull()
    expect(m.minter()).toBeNull()
  })
})
