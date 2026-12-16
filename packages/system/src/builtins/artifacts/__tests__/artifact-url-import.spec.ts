import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { importFromUrl, type OpenUrl, type UrlResponse } from '../artifact-url-import.js'
import { imageOf } from './support.js'

function response(partial: Partial<UrlResponse> & { bytes?: Buffer }): UrlResponse {
  return {
    status: partial.status ?? 200,
    location: partial.location ?? null,
    contentType: partial.contentType ?? 'image/png',
    body: partial.body ?? Readable.from(partial.bytes === undefined ? [] : [partial.bytes]),
  }
}

/** Resolves every name to a public address; an IP literal is judged as it is. */
const publicResolve = async (): Promise<readonly string[]> => ['93.184.216.34']

describe('importFromUrl', () => {
  it('fetches an image over https from a public address, connecting to the pinned address', async () => {
    const png = await imageOf('png')
    const open = vi.fn<OpenUrl>(async () => response({ bytes: png }))
    const out = await importFromUrl('https://images.example.com/a.png', {
      open,
      resolve: publicResolve,
    })
    expect(out).toEqual({ ok: true, bytes: png })
    expect(open.mock.calls[0]?.[0].address).toBe('93.184.216.34')
  })

  it('refuses plain http, credentials and an odd port, before anything is dialled', async () => {
    const open = vi.fn<OpenUrl>()
    for (const [url, reason] of [
      ['http://images.example.com/a.png', 'url-not-https'],
      ['https://user:pw@images.example.com/a.png', 'url-invalid'],
      ['https://images.example.com:8443/a.png', 'url-refused-target'],
      ['not a url', 'url-invalid'],
    ] as const) {
      expect(await importFromUrl(url, { open, resolve: publicResolve })).toMatchObject({
        ok: false,
        reason,
      })
    }
    expect(open).not.toHaveBeenCalled()
  })

  it('refuses loopback, private, link-local, shared and metadata targets', async () => {
    const open = vi.fn<OpenUrl>()
    for (const host of [
      '127.0.0.1',
      '[::1]',
      '10.0.0.1',
      '192.168.1.5',
      '172.16.0.9',
      '100.64.1.1',
      '169.254.169.254',
      '[::ffff:10.0.0.1]',
      '[fd00::1]',
      // 6to4 (2002::/16) embeds an IPv4 address a relay would connect to; Teredo (2001::/32) tunnels one.
      '[2002:a00:1::1]',
      '[2002:7f00:1::]',
      '[2001:0:4136:e378:8000:63bf:3fff:fdd2]',
    ]) {
      expect(await importFromUrl(`https://${host}/x.png`, { open })).toMatchObject({
        ok: false,
        reason: 'url-refused-target',
      })
    }
    // A name that RESOLVES to a private address is refused as well.
    expect(
      await importFromUrl('https://sneaky.example.com/x.png', {
        open,
        resolve: async () => ['93.184.216.34', '10.0.0.7'],
      }),
    ).toMatchObject({ ok: false, reason: 'url-refused-target', detail: 'private' })
    expect(open).not.toHaveBeenCalled()
  })

  it('judges every redirect again: a hop to 10.0.0.1 is refused, a hop to http too', async () => {
    const hop = (location: string): OpenUrl =>
      vi.fn(async () => response({ status: 302, location }))
    expect(
      await importFromUrl('https://images.example.com/a.png', {
        open: hop('https://10.0.0.1/x.png'),
        resolve: publicResolve,
      }),
    ).toMatchObject({ ok: false, reason: 'url-refused-target', detail: 'private' })
    expect(
      await importFromUrl('https://images.example.com/a.png', {
        open: hop('http://images.example.com/b.png'),
        resolve: publicResolve,
      }),
    ).toMatchObject({ ok: false, reason: 'url-not-https' })
  })

  it('follows at most three redirects', async () => {
    const png = await imageOf('png')
    let calls = 0
    const chain: OpenUrl = async () => {
      calls += 1
      return calls <= 3
        ? response({ status: 301, location: `https://images.example.com/${String(calls)}.png` })
        : response({ bytes: png })
    }
    expect(
      (
        await importFromUrl('https://images.example.com/0.png', {
          open: chain,
          resolve: publicResolve,
        })
      ).ok,
    ).toBe(true)
    calls = -1
    expect(
      await importFromUrl('https://images.example.com/0.png', {
        open: chain,
        resolve: publicResolve,
      }),
    ).toMatchObject({ ok: false, reason: 'url-too-many-redirects' })
  })

  it('refuses a body that is not an image, a non-200 and a body past the byte cap while it streams', async () => {
    const run = (res: UrlResponse) =>
      importFromUrl('https://images.example.com/a', {
        open: async () => res,
        resolve: publicResolve,
      })
    expect(
      await run(response({ contentType: 'text/html', bytes: Buffer.from('<html>') })),
    ).toMatchObject({
      ok: false,
      reason: 'url-not-an-image',
    })
    expect(await run(response({ status: 404 }))).toMatchObject({
      ok: false,
      reason: 'url-unreachable',
    })
    let produced = 0
    const endless = new Readable({
      read() {
        produced += 1
        this.push(Buffer.alloc(1024 * 1024, 1))
      },
    })
    expect(await run(response({ body: endless }))).toEqual({ ok: false, reason: 'too-large' })
    expect(produced).toBeLessThan(10)
  })

  it('gives up after its time', async () => {
    const hang: OpenUrl = (_target, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted'))),
      )
    expect(
      await importFromUrl('https://images.example.com/a.png', {
        open: hang,
        resolve: publicResolve,
        timeoutMs: 20,
      }),
    ).toMatchObject({ ok: false, reason: 'url-unreachable', detail: 'timeout' })
  })
})
