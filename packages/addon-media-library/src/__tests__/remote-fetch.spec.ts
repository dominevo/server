import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpImageFetch } from '../img-plane.js'
import {
  createRemoteFetch,
  isPrivateAddress,
  RateLimitedError,
  readCapped,
  retryAfterMsOf,
} from '../remote-fetch.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const PUBLIC = async (): Promise<string[]> => ['93.184.216.34']

function ok(body: Buffer): Response {
  return new Response(new Uint8Array(body), { status: 200 })
}

/** Chunks after which the "endless" body closes, so an uncapped reader ends and its spec fails red instead of hanging. */
const ENDLESS_STOP_CHUNKS = 64

/** A body far larger than any cap, with no content-length: counts the chunks pulled so a spec can see the reader stopped. */
function endless(): { response: Response; pulled: () => number } {
  let pulls = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1
      if (pulls > ENDLESS_STOP_CHUNKS) {
        controller.close()
        return
      }
      controller.enqueue(new Uint8Array(1024 * 1024))
    },
  })
  return {
    response: new Response(stream, { status: 200 }),
    pulled: () => pulls,
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('remote fetch rate limits', () => {
  it('turns a 429 into a RateLimitedError carrying its Retry-After', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('', { status: 429, headers: { 'Retry-After': '7' } })
    await expect(
      createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://api.test/x'),
    ).rejects.toMatchObject({ name: 'RateLimitedError', retryAfterMs: 7000 })
    await expect(
      createRemoteFetch({
        fetchImpl: async () => new Response('', { status: 429 }),
        resolve: PUBLIC,
      })('https://api.test/x'),
    ).rejects.toBeInstanceOf(RateLimitedError)
  })

  it('reads Retry-After as seconds or a date, and nothing otherwise', () => {
    expect(retryAfterMsOf('3')).toBe(3000)
    expect(retryAfterMsOf('Thu, 01 Jan 1970 00:00:10 GMT', 4000)).toBe(6000)
    expect(retryAfterMsOf(null)).toBeNull()
    expect(retryAfterMsOf('soon')).toBeNull()
  })
})

describe('remote fetch', () => {
  it('fetches an https image with no key header and returns the bytes', async () => {
    const seen: RequestInit[] = []
    const fetchImpl: typeof fetch = async (_url, init) => {
      if (init !== undefined) seen.push(init)
      return ok(JPEG)
    }
    const bytes = await createRemoteFetch({ fetchImpl, resolve: PUBLIC })(
      'https://cdn.example.com/a.jpg',
    )
    expect(bytes.equals(JPEG)).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.headers).toBeUndefined()
    expect(seen[0]?.redirect).toBe('manual')
  })

  it('refuses a redirect to a private host, and one to plain http', async () => {
    const redirectTo = (location: string) =>
      vi.fn(async () => new Response(null, { status: 302, headers: { location } }))
    await expect(
      createRemoteFetch({
        fetchImpl: redirectTo('https://10.0.0.5/x.jpg'),
        resolve: PUBLIC,
      })('https://cdn.example.com/a.jpg'),
    ).rejects.toThrow('not a public address')
    await expect(
      createRemoteFetch({
        fetchImpl: redirectTo('http://cdn.example.com/x.jpg'),
        resolve: PUBLIC,
      })('https://cdn.example.com/a.jpg'),
    ).rejects.toThrow('https')
  })

  it('follows a public redirect, at most 3 hops', async () => {
    let calls = 0
    const fetchImpl = vi.fn(async () => {
      calls += 1
      return calls < 3
        ? new Response(null, {
            status: 301,
            headers: { location: '/next.jpg' },
          })
        : ok(JPEG)
    })
    expect(
      (await createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://cdn.example.com/a.jpg'))
        .length,
    ).toBe(8)
    const loop = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: '/again' } }),
    )
    await expect(
      createRemoteFetch({ fetchImpl: loop, resolve: PUBLIC })('https://cdn.example.com/a.jpg'),
    ).rejects.toThrow('too many redirects')
  })

  it('refuses a hostname that resolves to a private address, and a literal one', async () => {
    const fetchImpl = vi.fn(async () => ok(JPEG))
    const toPrivate = createRemoteFetch({
      fetchImpl,
      resolve: async () => ['93.184.216.34', '10.1.2.3'],
    })
    await expect(toPrivate('https://rebind.example.com/a.jpg')).rejects.toThrow(
      'not a public address',
    )
    await expect(
      createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://127.0.0.1/a.jpg'),
    ).rejects.toThrow('not a public address')
    await expect(
      createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://[::1]/a.jpg'),
    ).rejects.toThrow('not a public address')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('classifies loopback, private, link-local, ULA and CGNAT addresses', () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.5.5',
      '192.168.1.1',
      '169.254.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isPrivateAddress(address), address).toBe(true)
    }
    for (const address of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111']) {
      expect(isPrivateAddress(address), address).toBe(false)
    }
  })
})

describe('size cap', () => {
  it('stops reading a body with no content-length once it passes the cap', async () => {
    const { response, pulled } = endless()
    await expect(readCapped(response, 3 * 1024 * 1024)).rejects.toThrow('too large')
    expect(pulled()).toBeLessThan(10)
  })

  it('applies to the arr fetch too', async () => {
    const { response, pulled } = endless()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    )
    await expect(httpImageFetch('http://sonarr.test/a.jpg', 'k')).rejects.toThrow('too large')
    expect(pulled()).toBeLessThan(20)
  })
})

describe('remote fetch headers', () => {
  it('sends the given headers to the first origin and drops them on a redirect elsewhere', async () => {
    const seen: Array<{ url: string; headers: unknown }> = []
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push({ url: String(url), headers: init?.headers })
      return String(url).startsWith('https://api.example.com')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://cdn.example.net/x' },
          })
        : ok(JPEG)
    }
    await createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://api.example.com/a', {
      headers: { Authorization: 'Bearer t' },
    })
    expect(seen[0]?.headers).toEqual({ Authorization: 'Bearer t' })
    expect(seen[1]?.headers).toBeUndefined()
  })

  it('posts a body to the first hop only and never replays it after a redirect', async () => {
    const seen: Array<{ method: unknown; body: unknown }> = []
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push({ method: init?.method, body: init?.body })
      return String(url).startsWith('https://api.example.com')
        ? new Response(null, { status: 307, headers: { location: 'https://cdn.example.net/x' } })
        : ok(JPEG)
    }
    await createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://api.example.com/login', {
      body: '{"k":1}',
    })
    expect(seen[0]).toEqual({ method: 'POST', body: '{"k":1}' })
    expect(seen[1]).toEqual({ method: undefined, body: undefined })
  })
})

describe('remote fetch kept to its origin', () => {
  const redirectingTo = (location: string): { seen: string[]; fetchImpl: typeof fetch } => {
    const seen: string[] = []
    const fetchImpl: typeof fetch = async (url) => {
      seen.push(String(url))
      return seen.length === 1
        ? new Response(null, { status: 302, headers: { location } })
        : ok(JPEG)
    }
    return { seen, fetchImpl }
  }

  it('asks no other origin when told to keep its redirects there', async () => {
    const { seen, fetchImpl } = redirectingTo('https://cdn.example.net/x')
    await expect(
      createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://api.example.com/a', {
        sameOriginRedirects: true,
      }),
    ).rejects.toThrow('another origin')
    expect(seen).toEqual(['https://api.example.com/a'])
  })

  it('follows a redirect that stays on the origin', async () => {
    const { seen, fetchImpl } = redirectingTo('/b')
    await createRemoteFetch({ fetchImpl, resolve: PUBLIC })('https://api.example.com/a', {
      sameOriginRedirects: true,
    })
    expect(seen).toEqual(['https://api.example.com/a', 'https://api.example.com/b'])
  })
})
