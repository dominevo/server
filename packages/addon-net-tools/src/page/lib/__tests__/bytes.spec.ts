import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', () => ({ hubPath: (path: string) => `/prefix${path}` }))

import { downloadShareFile, NetBytesError, uploadShareFile } from '../bytes.js'

interface SeenRequest {
  readonly url: string
  readonly method: string | undefined
  readonly authorization: string | null
}

function stubHub(response: Response, token: string | null): SeenRequest[] {
  const seen: SeenRequest[] = []
  vi.stubGlobal('localStorage', { getItem: () => token })
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    seen.push({
      url,
      method: init?.method,
      authorization: new Headers(init?.headers).get('authorization'),
    })
    return Promise.resolve(response)
  })
  return seen
}

const ADDRESS = { hostId: 'nas 1', shareId: 'files', path: 'archive/a b.txt' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the browser byte path', () => {
  it('puts the file under the hub prefix, path-encoded, with the session bearer', async () => {
    const seen = stubHub(new Response(null, { status: 204 }), 'tok')
    await uploadShareFile(ADDRESS, new File(['x'], 'a b.txt'))
    expect(seen).toEqual([
      {
        url: '/prefix/addon/net-tools/upload/nas%201/files?path=archive%2Fa%20b.txt',
        method: 'PUT',
        authorization: 'Bearer tok',
      },
    ])
  })

  it('sends no Authorization header when there is no session token', async () => {
    const seen = stubHub(new Response(null, { status: 204 }), null)
    await uploadShareFile(ADDRESS, new File(['x'], 'a.txt'))
    expect(seen[0]?.authorization).toBeNull()
  })

  it('surfaces the refusal the data plane named', async () => {
    stubHub(new Response(JSON.stringify({ reason: 'exists' }), { status: 409 }), 'tok')
    const error = await uploadShareFile(ADDRESS, new File(['x'], 'a.txt')).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NetBytesError)
    expect(error).toMatchObject({ reason: 'exists', status: 409 })
  })

  it('falls back to the status when the body names nothing', async () => {
    stubHub(new Response('<html>bad gateway</html>', { status: 502 }), 'tok')
    const error = await uploadShareFile(ADDRESS, new File(['x'], 'a.txt')).catch((e: unknown) => e)
    expect(error).toMatchObject({ reason: 'http-502', status: 502 })
  })

  /** Records the anchor the page clicks to hand the download to the browser. */
  const stubAnchor = (): { href: string; download: string; clicks: number }[] => {
    const anchors: { href: string; download: string; clicks: number }[] = []
    vi.stubGlobal('document', {
      createElement: () => {
        const anchor = {
          href: '',
          download: '',
          rel: '',
          clicks: 0,
          click: () => {
            anchor.clicks += 1
          },
        }
        anchors.push(anchor)
        return anchor
      },
    })
    return anchors
  }

  it('a download is checked first, then left to the browser: the page never reads the bytes', async () => {
    const seen = stubHub(new Response(null, { status: 204 }), 'tok')
    const anchors = stubAnchor()
    await downloadShareFile(ADDRESS, 'a b.txt')
    const url = '/prefix/addon/net-tools/download/nas%201/files?path=archive%2Fa%20b.txt'
    expect(seen).toEqual([
      { url: `${url}&check=1`, method: undefined, authorization: 'Bearer tok' },
    ])
    expect(anchors).toEqual([
      expect.objectContaining({ href: url, download: 'a b.txt', clicks: 1 }),
    ])
  })

  it('a refused download shows its reason and starts no navigation', async () => {
    stubHub(new Response(JSON.stringify({ reason: 'host-key-changed' }), { status: 409 }), 'tok')
    const anchors = stubAnchor()
    const error = await downloadShareFile(ADDRESS, 'a.txt').catch((e: unknown) => e)
    expect(error).toMatchObject({ reason: 'host-key-changed', status: 409 })
    expect(anchors).toEqual([])
  })
})
