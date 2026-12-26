/**
 * Recorded media asks for the camera's access (planning#1644, D1274). One row per plane: a person
 * who holds camera A reads A and is refused B, through the function `main.ts` mounts for every data
 * plane, over a live listener. Then who else is served, and what a refusal looks like.
 *
 * Disarm checks:
 *   - the `live` refusal dropped from `serve-data-plane.ts` -> every "refuses camera B" by address;
 *   - `judgeAnswer` left off its proxy call -> every "refuses camera B" by answer, and the no-name row;
 *   - `personal` left off it -> the shared-cache row.
 */
import {
  type AddonDataPlaneEndpoint,
  CAMERA_NOT_ALLOWED_REASON,
  type CredentialScope,
  type DataPlaneDeviceGate,
  type DataPlaneHandler,
  type IScopedLogger,
  MEDIA_DEVICE_HEADER,
  type ShareViewKind,
} from '@dominevo/types'
import {
  createAddonDataPlaneFacility,
  DataPlaneRegistry,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { createDataPlaneServer } from '../../api/data-plane/serve-data-plane.js'
import {
  DEVICE_CREDENTIAL_RATE,
  LIVE_MEDIA_RATE,
  PUBLIC_PLANE_FAILURE_RATE,
  TALK_MEDIA_RATE,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { Principal } from '../credential-verifier.js'
import {
  adminSession,
  fakeVerifier,
  mintedToken,
  personSession,
} from './fake-credential-verifier.js'

const A = 31
const B = 32
/** A lens of camera A: it stands under it in the device tree. */
const LENS_OF_A = 310
const REMOVED = 999

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === LENS_OF_A ? [A] : []),
  getType: (id) => (id === REMOVED ? null : 'camera'),
  getLocation: () => null,
}

const holds = (...ids: readonly number[]): CredentialScope => ({
  type: 'grants',
  items: ids.map((deviceId) => ({ kind: 'device', deviceId })),
})

function logger() {
  const warn = vi.fn()
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return { l, warn }
}

const BYTES = 'the bytes of the picture'

/** Footage, stills and clips: the address names the camera and the handler serves what is asked. */
const byAddress: DataPlaneHandler = (_req, res) => {
  res.writeHead(200, { 'cache-control': 'private, max-age=60' }).end(BYTES)
}

/** Rows by id: the handler names the row's camera, as the real ones do. */
const CAMERA_OF_ROW: Readonly<Record<string, number>> = {
  '/m/1': A,
  '/m/2': B,
  '/m/3': LENS_OF_A,
  '/m/0': 0,
}
const byRow: DataPlaneHandler = (req, res) => {
  const path = (req.url ?? '').split('?')[0] ?? ''
  if (path === '/m/unnamed') {
    res.writeHead(200).end(BYTES)
    return
  }
  const camera = CAMERA_OF_ROW[path]
  if (camera === undefined) {
    res.writeHead(404, { 'server-timing': 'resolve;dur=1' }).end()
    return
  }
  const headers = {
    [MEDIA_DEVICE_HEADER]: String(camera),
    etag: '"1"',
    'cache-control': 'public, max-age=31536000, immutable',
  }
  if (req.headers['if-none-match'] === '"1"') res.writeHead(304, headers).end()
  else if (req.headers.range !== undefined) {
    res.writeHead(206, { ...headers, 'content-range': `bytes 0-2/${BYTES.length}` }).end('the')
  } else res.writeHead(200, headers).end(BYTES)
}

const open: (() => Promise<void>)[] = []
beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  removePolicy()
  await Promise.all(open.splice(0).map((close) => close()))
})

interface Hub {
  readonly get: (
    path: string,
    init?: { readonly headers?: Record<string, string>; readonly as?: string },
  ) => Promise<Response>
  readonly warn: ReturnType<typeof vi.fn>
  readonly principals: Record<string, Principal>
}

/** The hub's own data-plane branch (`main.ts` mounts the same function) over a live listener. */
async function hub(
  gate: DataPlaneDeviceGate,
  handler: DataPlaneHandler,
  share?: readonly ShareViewKind[],
): Promise<Hub> {
  const { l, warn } = logger()
  const registry = new DataPlaneRegistry()
  const facility = createAddonDataPlaneFacility({
    addonId: 'addon',
    logger: l,
    sink: {
      set: (id, eps: readonly AddonDataPlaneEndpoint[]) => registry.registerAddon(id, eps),
    },
  })
  open.push(() => facility.dispose())
  await facility.dataPlane.serve({
    prefix: 'plane',
    access: 'viewer',
    deviceGate: gate,
    handler,
    ...(share !== undefined ? { share } : {}),
  })
  const principals: Record<string, Principal> = { person: personSession([holds(A)]) }
  const serve = createDataPlaneServer({
    verifier: fakeVerifier(principals),
    lookup: () => lookup,
    clientOf: () => 'client',
    limiters: {
      publicPlane: createRateLimiter(PUBLIC_PLANE_FAILURE_RATE),
      deviceCredential: createRateLimiter(DEVICE_CREDENTIAL_RATE),
      live: createRateLimiter(LIVE_MEDIA_RATE),
      talk: createRateLimiter(TALK_MEDIA_RATE),
    },
    logger: l,
  })
  const app = Fastify()
  app.all<{ Params: { '*': string } }>('/addon/addon/*', async (request, reply) => {
    const forwardSubPath = request.params['*']
    const match = registry.match('addon', forwardSubPath)
    if (match === null) throw new Error('no plane')
    return serve(request, reply, { addonId: 'addon', match, forwardSubPath })
  })
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  open.push(() => app.close())
  return {
    warn,
    principals,
    get: (path, init) =>
      fetch(`${base}/addon/addon/plane${path}`, {
        headers: { authorization: `Bearer ${init?.as ?? 'person'}`, ...init?.headers },
      }),
  }
}

describe('a plane whose address names the camera', () => {
  const routes: readonly (readonly [string, DataPlaneDeviceGate, (camera: number) => string])[] = [
    ['recorded footage, the directory', 'recording', (c) => `/${c}/directory?from=1&to=2`],
    ['recorded footage, a segment', 'recording', (c) => `/${c}/high/2026/12/26/10/1.m4s`],
    ['a recorded still', 'recording', (c) => `/${c}/1766740000000.jpg`],
    ['a clip file', 'videoclips', (c) => `/${c}/clip-key.mp4`],
    ['a clip thumbnail', 'videoclips', (c) => `/${c}/clip-key.jpg`],
  ]
  for (const [name, gate, path] of routes) {
    it(`${name}: serves camera A, refuses camera B`, async () => {
      const h = await hub(gate, byAddress)
      const mine = await h.get(path(A))
      expect(mine.status).toBe(200)
      expect(await mine.text()).toBe(BYTES)

      const other = await h.get(path(B))
      expect(other.status).toBe(403)
      expect(await other.json()).toEqual({
        error: 'No access to this camera',
        reason: CAMERA_NOT_ALLOWED_REASON,
      })
      expect(other.headers.get('cache-control')).toBe('no-store')
      expect(h.warn).toHaveBeenCalledWith(
        'recorded media: refused',
        expect.objectContaining({ tags: { deviceId: B } }),
      )
    })
  }

  it('answers a camera that does not exist as one that is not granted', async () => {
    const h = await hub('recording', byAddress)
    const refused = await h.get(`/${B}/directory`)
    const unknown = await h.get(`/${REMOVED}/directory`)
    expect([unknown.status, await unknown.text()]).toEqual([refused.status, await refused.text()])
  })

  it('refuses an address that names no camera', async () => {
    const h = await hub('recording', byAddress)
    expect((await h.get('/not-a-camera/directory')).status).toBe(403)
  })

  it('serves a lens to the holder of the camera it belongs to, not the reverse', async () => {
    const h = await hub('recording', byAddress)
    expect((await h.get(`/${LENS_OF_A}/directory`)).status).toBe(200)
    h.principals['lens'] = personSession([holds(LENS_OF_A)])
    expect((await h.get(`/${A}/directory`, { as: 'lens' })).status).toBe(403)
  })

  it('serves an administrator every camera, a removed one included', async () => {
    const h = await hub('recording', byAddress)
    h.principals['admin'] = adminSession()
    for (const camera of [A, B, REMOVED]) {
      expect((await h.get(`/${camera}/directory`, { as: 'admin' })).status).toBe(200)
    }
  })

  it('takes a withdrawn grant from the next request on', async () => {
    const h = await hub('recording', byAddress)
    expect((await h.get(`/${A}/directory`)).status).toBe(200)
    h.principals['person'] = personSession([holds()])
    expect((await h.get(`/${A}/directory`)).status).toBe(403)
  })

  it('serves a token the cameras its grants name', async () => {
    const h = await hub('recording', byAddress)
    h.principals['token'] = mintedToken([
      { type: 'addon', target: 'addon', access: ['view'] },
      { type: 'device', selector: { kind: 'ids', ids: [A] }, access: ['view'] },
    ])
    expect((await h.get(`/${A}/directory`, { as: 'token' })).status).toBe(200)
    expect((await h.get(`/${B}/directory`, { as: 'token' })).status).toBe(403)
  })
})

describe('a plane whose address names a row', () => {
  for (const [name, gate] of [
    ['a detection picture', 'event-media'],
    ['a finished export', 'recording-export'],
  ] as const) {
    it(`${name}: serves camera A, refuses camera B as an unknown row`, async () => {
      const h = await hub(gate, byRow)
      const mine = await h.get('/m/1')
      expect(mine.status).toBe(200)
      expect(await mine.text()).toBe(BYTES)

      const refused = await h.get('/m/2')
      const unknown = await h.get('/m/77')
      expect(refused.status).toBe(404)
      const facts = async (r: Response) => ({
        status: r.status,
        body: await r.text(),
        headers: [...r.headers].filter(([k]) => !['date'].includes(k)),
      })
      expect(await facts(refused)).toEqual(await facts(unknown))
      expect(h.warn).toHaveBeenCalledWith(
        'recorded media: refused',
        expect.objectContaining({ tags: { deviceId: B } }),
      )
    })
  }

  it('serves a lens to the holder of its camera', async () => {
    expect((await (await hub('event-media', byRow)).get('/m/3')).status).toBe(200)
  })

  it('judges a conditional and a range request like any other', async () => {
    const h = await hub('event-media', byRow)
    const etag = { 'if-none-match': '"1"' }
    const range = { range: 'bytes=0-2' }
    expect((await h.get('/m/1', { headers: etag })).status).toBe(304)
    expect((await h.get('/m/2', { headers: etag })).status).toBe(404)
    const part = await h.get('/m/1', { headers: range })
    expect([part.status, await part.text()]).toEqual([206, 'the'])
    expect((await h.get('/m/2', { headers: range })).status).toBe(404)
  })

  it('refuses media that names no camera, and says so in the log', async () => {
    const h = await hub('event-media', byRow)
    expect((await h.get('/m/unnamed')).status).toBe(404)
    expect(h.warn).toHaveBeenCalledWith(
      'recorded media: refused, the answer names no camera',
      expect.objectContaining({ meta: expect.objectContaining({ row: '/m/unnamed' }) }),
    )
    h.principals['admin'] = adminSession()
    expect((await h.get('/m/unnamed', { as: 'admin' })).status).toBe(200)
  })

  it('serves an uploaded photograph to a person who may list them', async () => {
    const h = await hub('event-media', byRow)
    expect((await h.get('/m/0')).status).toBe(404)
    h.principals['person'] = personSession([
      {
        type: 'grants',
        items: [{ kind: 'feature', featureId: 'analytics.faces', effect: 'grant' }],
      },
    ])
    expect((await h.get('/m/0')).status).toBe(200)
  })

  it('serves a share link the cameras it names, whoever made it', async () => {
    const h = await hub('event-media', byRow, ['events-view'])
    h.principals['link'] = mintedToken([
      { type: 'share-view', grant: { kind: 'events-view', deviceIds: [A] } },
    ])
    expect((await h.get('/m/1', { as: 'link' })).status).toBe(200)
    expect((await h.get('/m/2', { as: 'link' })).status).toBe(404)
    expect((await h.get('/m/0', { as: 'link' })).status).toBe(404)
  })

  it('takes a withdrawn grant from the next request on, a cached picture included', async () => {
    const h = await hub('event-media', byRow)
    expect((await h.get('/m/1')).status).toBe(200)
    h.principals['person'] = personSession([holds()])
    expect((await h.get('/m/1', { headers: { 'if-none-match': '"1"' } })).status).toBe(404)
  })

  it('keeps the picture out of shared caches and the camera out of the answer', async () => {
    const got = await (await hub('event-media', byRow)).get('/m/1')
    expect(got.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    expect(got.headers.get('vary')).toBe('Authorization, Cookie')
    expect(got.headers.get(MEDIA_DEVICE_HEADER)).toBeNull()
  })
})
