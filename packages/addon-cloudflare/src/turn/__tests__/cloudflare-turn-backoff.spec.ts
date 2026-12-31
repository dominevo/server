import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloudflareTurnService } from '../cloudflare-turn.js'
import { RETRY_FIRST_PAUSE_MS, RETRY_PAUSE_MAX_MS } from '../retry-pause.js'

const ICE = { iceServers: { urls: ['turn:cf.test:3478'], username: 'u', credential: 'c' } }
const HALF_A_DAY_MS = 12 * 60 * 60_000

interface Lines {
  readonly logger: IScopedLogger
  readonly error: ReturnType<typeof vi.fn>
  readonly info: ReturnType<typeof vi.fn>
  readonly debug: ReturnType<typeof vi.fn>
}

function lines(): Lines {
  const error = vi.fn()
  const info = vi.fn()
  const debug = vi.fn()
  const logger: IScopedLogger = {
    error,
    warn: vi.fn(),
    info,
    debug,
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, error, info, debug }
}

const fetchMock = vi.fn()
const ok = async () => new Response(JSON.stringify(ICE), { status: 200 })
const refused = async () => new Response('nope', { status: 401, statusText: 'Unauthorized' })

/** The refresh behind a served cache runs on: let it end. Only the date is faked. */
const settled = async (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function service(log: Lines): CloudflareTurnService {
  return new CloudflareTurnService({ accountId: 'KEY-12345678', apiToken: 'tok' }, log.logger)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 })
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CloudflareTurnService: a failed credential fetch is not repeated at once', () => {
  it('asks nothing during the pause, and again when it is over', async () => {
    fetchMock.mockImplementation(refused)
    const turn = service(lines())
    await expect(turn.getTurnServers()).resolves.toEqual([])
    for (let i = 0; i < 20; i++) await expect(turn.getTurnServers()).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(RETRY_FIRST_PAUSE_MS - 1)
    await turn.getTurnServers()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    await turn.getTurnServers()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('doubles the pause with each failure in a row, up to the ceiling', async () => {
    fetchMock.mockImplementation(refused)
    const turn = service(lines())
    await turn.getTurnServers()
    const pauses: number[] = []
    for (let attempt = 0; attempt < 9; attempt++) {
      const calls = fetchMock.mock.calls.length
      let waited = 0
      while (fetchMock.mock.calls.length === calls) {
        vi.advanceTimersByTime(1_000)
        waited += 1_000
        await turn.getTurnServers()
      }
      pauses.push(waited)
    }
    expect(pauses.slice(0, 4)).toEqual([30_000, 60_000, 120_000, 240_000])
    expect(pauses.slice(-2)).toEqual([RETRY_PAUSE_MAX_MS, RETRY_PAUSE_MAX_MS])
  })

  it('a success ends the pause: the next failure waits the first pause again', async () => {
    fetchMock.mockImplementation(refused)
    const turn = service(lines())
    await turn.getTurnServers()
    vi.advanceTimersByTime(RETRY_FIRST_PAUSE_MS)
    await turn.getTurnServers()
    fetchMock.mockImplementation(ok)
    vi.advanceTimersByTime(2 * RETRY_FIRST_PAUSE_MS)
    await expect(turn.getTurnServers()).resolves.toHaveLength(1)

    fetchMock.mockImplementation(refused)
    vi.advanceTimersByTime(HALF_A_DAY_MS)
    await turn.getTurnServers()
    await settled()
    expect(fetchMock).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(RETRY_FIRST_PAUSE_MS - 1)
    await turn.getTurnServers()
    await settled()
    expect(fetchMock).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(1)
    await turn.getTurnServers()
    await settled()
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('runs one attempt at a time, whoever asks while it is under way', async () => {
    let answer: (res: Response) => void = () => undefined
    fetchMock.mockImplementation(
      async () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    )
    const turn = service(lines())
    const asked = [turn.getTurnServers(), turn.getTurnServers(), turn.getTurnServers()]
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    answer(await ok())
    for (const servers of await Promise.all(asked)) expect(servers).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('serves what it holds while a refresh keeps failing, and asks once per pause', async () => {
    fetchMock.mockImplementation(ok)
    const turn = service(lines())
    await turn.getTurnServers()
    fetchMock.mockImplementation(refused)
    vi.advanceTimersByTime(HALF_A_DAY_MS)
    for (let i = 0; i < 10; i++) {
      await expect(turn.getTurnServers()).resolves.toHaveLength(1)
      await settled()
    }
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('CloudflareTurnService: a failing stretch is one episode in the log', () => {
  it('says the first failure, a new reason and the end; the repeats are debug', async () => {
    fetchMock.mockImplementation(refused)
    const log = lines()
    const turn = service(log)
    await turn.getTurnServers()
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(RETRY_PAUSE_MAX_MS)
      await turn.getTurnServers()
    }
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error.mock.calls[0]?.[1]).toMatchObject({
      meta: { reason: 'http-401', status: 401, nextAttemptInMs: RETRY_FIRST_PAUSE_MS },
    })
    const repeats = log.debug.mock.calls.filter(
      ([message]) => message === 'Cloudflare TURN fetch failed',
    )
    expect(repeats).toHaveLength(4)

    fetchMock.mockImplementation(async () => {
      throw new Error('no route')
    })
    vi.advanceTimersByTime(RETRY_PAUSE_MAX_MS)
    await turn.getTurnServers()
    expect(log.error).toHaveBeenCalledTimes(2)
    expect(log.error.mock.calls[1]?.[1]).toMatchObject({ meta: { reason: 'network' } })

    fetchMock.mockImplementation(ok)
    vi.advanceTimersByTime(RETRY_PAUSE_MAX_MS)
    await turn.getTurnServers()
    expect(log.info).toHaveBeenCalledWith(
      'Cloudflare TURN fetch works again',
      expect.objectContaining({ meta: expect.objectContaining({ was: 'network', repeats: 4 }) }),
    )
    expect(log.error).toHaveBeenCalledTimes(2)
  })

  it('never writes the key or the token into a line', async () => {
    fetchMock.mockImplementation(refused)
    const log = lines()
    await service(log).getTurnServers()
    const written = JSON.stringify([log.error.mock.calls, log.debug.mock.calls.slice(1)])
    expect(written).not.toContain('KEY-12345678')
    expect(written).not.toContain('"tok"')
  })
})
