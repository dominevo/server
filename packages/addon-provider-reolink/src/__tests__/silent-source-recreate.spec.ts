/**
 * A cached listening server that went down is recreated (the library tears a
 * server down after ~15 s with no client). A caller joining a materialize run
 * that has been in flight for a while logs it, instead of waiting in silence.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MATERIALIZE_RUN_TIMEOUT_MS, ReolinkCamera } from '../reolink-camera.js'

afterEach(() => {
  vi.useRealTimers()
})

function makeCamera() {
  const close = vi.fn(async () => undefined)
  const cached = { server: { listening: true }, close }
  const camera = Object.create(ReolinkCamera.prototype)
  const warn = vi.fn()
  Object.defineProperties(camera, {
    id: { value: 3628 },
    active: { value: new Map([['native:main', { camStreamId: 'native:main', server: cached }]]) },
    ctx: { value: { logger: { warn, info: vi.fn(), debug: vi.fn(), error: vi.fn() } } },
    syncKeepAwake: { value: vi.fn() },
    // Recreation proceeds to a login; stop it there — the point is what happened before.
    ensureApi: { value: async () => Promise.reject(new Error('stop here')) },
    materializeInFlight: { value: new Map() },
    materializeStartedAt: { value: new Map() },
  })
  return { camera, close, cached, warn }
}

describe('ensureRfc4571Server cached entry', () => {
  it('recreates the server when the cached one is no longer listening', async () => {
    const { camera, close, cached } = makeCamera()
    cached.server.listening = false
    const result = await camera.ensureRfc4571Server('native:main', 0, 'main')
    expect(close).toHaveBeenCalledWith('recreate')
    expect(camera.active.has('native:main')).toBe(false)
    expect(result).toBeNull()
  })

  it('keeps a listening server', async () => {
    const { camera, close, cached } = makeCamera()
    const result = await camera.ensureRfc4571Server('native:main', 0, 'main')
    expect(close).not.toHaveBeenCalled()
    expect(result).toBe(cached)
  })
})

describe('materializeStreamSocket joining an old run', () => {
  it('warns with the deviceId when it joins a run in flight for over 20 s', async () => {
    vi.useFakeTimers()
    const { camera, warn } = makeCamera()
    camera.materializeInFlight.set('native:main', new Promise<void>(() => {}))
    camera.materializeStartedAt.set('native:main', Date.now())
    void camera.materializeStreamSocket('native:main')
    expect(warn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(21_000)
    void camera.materializeStreamSocket('native:main')
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('joining a run still in flight'),
      expect.objectContaining({ tags: { deviceId: 3628, camStreamId: 'native:main' } }),
    )
  })
})

describe('materializeStreamSocket run bound (planning#1434)', () => {
  /** A camera whose `ensureRfc4571Server` calls are scripted, one deferred promise per call. */
  function scripted() {
    const { camera, warn } = makeCamera()
    const calls: Array<(server: unknown) => void> = []
    const publishOne = vi.fn(async () => undefined)
    Object.defineProperties(camera, {
      getChannel: { value: () => 0 },
      lensAddress: { value: () => undefined },
      cachedStreamDescriptors: { value: [] },
      publishOne: { value: publishOne },
      ensureRfc4571Server: {
        value: () => new Promise((resolve) => calls.push(resolve)),
      },
    })
    const server = (port: number) => ({
      host: '127.0.0.1',
      port,
      username: 'u',
      password: 'p',
      sdp: 'sdp',
      videoType: 'H264',
    })
    return { camera, warn, calls, publishOne, server }
  }

  it('a run that never settles is released after the bound, and the next dial starts a new run', async () => {
    vi.useFakeTimers()
    const { camera, warn, calls } = scripted()
    const first = camera.materializeStreamSocket('native:main')
    camera.materializeStreamSocket('native:main')
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(MATERIALIZE_RUN_TIMEOUT_MS + 1)
    await first
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('run gave up'),
      expect.objectContaining({
        tags: { deviceId: 3628, camStreamId: 'native:main' },
        meta: expect.objectContaining({ reason: 'run-timeout' }),
      }),
    )
    void camera.materializeStreamSocket('native:main')
    expect(calls).toHaveLength(2)
  })

  it('a superseded run that settles late does not publish', async () => {
    vi.useFakeTimers()
    const { camera, calls, publishOne, server } = scripted()
    const first = camera.materializeStreamSocket('native:main')
    await vi.advanceTimersByTimeAsync(MATERIALIZE_RUN_TIMEOUT_MS + 1)
    await first
    const second = camera.materializeStreamSocket('native:main')
    calls[0]?.(server(1111)) // the hung attempt finally completes
    await vi.advanceTimersByTimeAsync(0)
    expect(publishOne).not.toHaveBeenCalled()
    calls[1]?.(server(2222))
    await second
    expect(publishOne).toHaveBeenCalledTimes(1)
    expect(publishOne).toHaveBeenCalledWith(
      expect.objectContaining({ url: expect.stringContaining(':2222') }),
    )
  })

  it('a run inside the bound is not given up', async () => {
    vi.useFakeTimers()
    const { camera, warn, calls, publishOne, server } = scripted()
    const run = camera.materializeStreamSocket('native:main')
    await vi.advanceTimersByTimeAsync(MATERIALIZE_RUN_TIMEOUT_MS - 1_000)
    calls[0]?.(server(3333))
    await run
    expect(publishOne).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('gave up'), expect.anything())
  })
})
