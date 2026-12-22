import { describe, expect, it, vi } from 'vitest'
import { createCliLatestReader, CLI_LATEST_TTL_MS } from '../cli-latest.js'

function okFetch(version: string) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ version }), { status: 200 }),
  )
}

describe('createCliLatestReader', () => {
  it('sends the package name only: no body, no identifying header, a timeout signal', async () => {
    const fetchFn = okFetch('2.0.0')
    const read = createCliLatestReader({ fetch: fetchFn, now: () => 1_000 })
    const out = await read()
    expect(out.latest).toBe('2.0.0')
    const [url, init] = fetchFn.mock.calls[0] ?? []
    expect(url).toBe('https://registry.npmjs.org/dominevo/latest')
    expect(init?.body).toBeUndefined()
    expect(Object.keys(init?.headers ?? {})).toEqual(['accept'])
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('serves a second read from the cache within the window and refreshes after it', async () => {
    const fetchFn = okFetch('2.0.0')
    let now = 0
    const read = createCliLatestReader({ fetch: fetchFn, now: () => now })
    await read()
    now = CLI_LATEST_TTL_MS - 1
    await read()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    now = CLI_LATEST_TTL_MS + 1
    await read()
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('a failure throws and is never cached', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ version: '3.0.0' }), { status: 200 }))
    const read = createCliLatestReader({ fetch: fetchFn, now: () => 0 })
    await expect(read()).rejects.toThrow('503')
    expect((await read()).latest).toBe('3.0.0')
  })

  it('an answer without a version is a failure, not an empty latest', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 }))
    const read = createCliLatestReader({ fetch: fetchFn, now: () => 0 })
    await expect(read()).rejects.toThrow('no version')
  })
})
