import type * as http from 'node:http'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  signedOutAt,
  browserHeaders,
  hubHeaders,
  staticRoute,
  type MessageHeaders,
} from '../ui/shots/lib/viewer-run.ts'

const ROOT = path.resolve('/srv/viewer-dist')
const HUB = new URL('https://192.0.2.10:4443')
const LOCAL = 'http://127.0.0.1:5123'

function upstreamResponse(headers: http.IncomingHttpHeaders): MessageHeaders {
  return { headers }
}

describe('ui:shots --viewer local origin', () => {
  it('serves a file of the export under the viewer mount', () => {
    expect(staticRoute(ROOT, '/viewer/dominevo/_expo/app.js?v=1')).toEqual({
      kind: 'static',
      file: path.join(ROOT, '_expo/app.js'),
    })
  })

  it('never serves a path that escapes the export', () => {
    expect(staticRoute(ROOT, '/viewer/dominevo/%2e%2e/%2e%2e/etc/passwd')).toEqual({
      kind: 'static',
      file: ROOT,
    })
  })

  it('proxies everything outside the mount to the hub', () => {
    expect(staticRoute(ROOT, '/trpc/auth.me')).toEqual({ kind: 'proxy' })
  })

  it('answers a malformed escape instead of throwing', () => {
    expect(staticRoute(ROOT, '/viewer/dominevo/%E0%A4%A')).toEqual({ kind: 'bad' })
  })

  it('drops the cookie Domain and keeps redirects on the local origin', () => {
    const out = browserHeaders(
      upstreamResponse({
        'set-cookie': ['session=abc; Domain=192.0.2.10; Path=/; HttpOnly'],
        location: `${HUB.origin}/viewer/dominevo/cameras`,
      }),
      HUB,
      LOCAL,
    )
    expect(out['set-cookie']).toEqual(['session=abc; Path=/; HttpOnly'])
    expect(out.location).toBe(`${LOCAL}/viewer/dominevo/cameras`)
  })

  it('presents the hub origin to the hub', () => {
    const req = { headers: { origin: LOCAL, referer: `${LOCAL}/x`, host: '127.0.0.1:5123' } }
    const out = hubHeaders(req, HUB, LOCAL)
    expect(out).toMatchObject({ host: HUB.host, origin: HUB.origin, referer: `${HUB.origin}/x` })
  })

  it('names a shot that landed on a sign-in screen', () => {
    expect(signedOutAt('/viewer/dominevo/auth')).toBe(true)
    expect(signedOutAt('/viewer/dominevo/connect')).toBe(true)
    expect(signedOutAt('/')).toBe(true)
    expect(signedOutAt('/viewer/dominevo/cameras')).toBe(false)
    expect(signedOutAt('/viewer/dominevo/settings/cameras')).toBe(false)
    expect(signedOutAt('/viewer/dominevo/authorizations')).toBe(false)
  })
})
