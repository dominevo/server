/**
 * planning#1499: the correction bar of a push. `GET review/<dlv>` lists the frozen boxes,
 * `GET review/<dlv>/frame` serves the clean frame, `POST review/<dlv>` answers boxes.
 *
 * Disarm: skip the camera-access check -> the 403 cases fail; put the track id in the JSON -> the
 * "no track id" case fails; answer a box without the set lock -> review-answers.spec fails; send the frame whatever
 * `?w=` says -> "a picture no wider than asked" fails; end the body without waiting for the socket ->
 * "a reader that takes nothing is cut" fails (planning#1634).
 */
import { readFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { connect } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type InMemoryRecords,
} from '@dominevo/types'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import {
  makeLogRecorder,
  makeSilentLogger,
} from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { answerBox, type NcReviewAnswerDeps } from '../review-answers.js'
import {
  createReviewHandler,
  type NcReviewHubPorts,
  REVIEW_POST_MAX_BYTES,
  reviewPathOf,
} from '../review-plane.js'
import { buildReviewSet } from '../review-set.js'
import { NcReviewSetStore, type ReviewSetBlobs } from '../review-set-store.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
const FRAME = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

let world: InMemoryRecords
let blobs: Map<string, Buffer>
let server: Server | null = null

afterEach(() => {
  server?.close()
  server = null
})

const fakeBlobs: ReviewSetBlobs = {
  write: async (d, id, b) => {
    blobs.set(`${d}/${id}`, b)
  },
  read: async (d, id) => {
    const b = blobs.get(`${d}/${id}`)
    if (b === undefined) throw new Error('missing')
    return b
  },
  delete: async (d, id) => {
    blobs.delete(`${d}/${id}`)
  },
}

interface Reply {
  readonly status: number
  readonly type: string
  readonly cache: string
  readonly raw: Buffer
  readonly body: Record<string, unknown>
}

async function call(
  handler: DataPlaneHandler,
  path: string,
  userId: string | null,
  method: 'GET' | 'POST' = 'GET',
  payload?: string,
): Promise<Reply> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const { port } = address
  const headers: Record<string, string> =
    userId === null ? {} : { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const raw = Buffer.concat(chunks)
        const type = String(res.headers['content-type'] ?? '')
        ok({
          status: res.statusCode ?? 0,
          type,
          cache: String(res.headers['cache-control'] ?? ''),
          raw,
          body: type.includes('json') ? JSON.parse(raw.toString('utf8')) : {},
        })
      })
    })
    req.on('error', fail)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

async function setup(
  over: {
    camera?: Awaited<ReturnType<NcReviewHubPorts['camera']>>
    mayAccess?: NcReviewHubPorts['mayAccess']
    withSet?: boolean
    cameraDeviceId?: number
    unloaded?: boolean
    /** [ms from the frame, box x, box y] of the subject. */
    trail?: ReadonlyArray<readonly [number, number, number]>
    frame?: { readonly jpeg: Buffer; readonly width: number; readonly height: number }
    frameStallMs?: number
  } = {},
) {
  const log = makeLogRecorder()
  world = makeNcRecords()
  blobs = new Map()
  const sets = new NcReviewSetStore({
    records: world.records,
    logger: makeSilentLogger(),
    blobs: fakeBlobs,
    now: () => T0,
  })
  const built = buildReviewSet({
    recordId: 'rec-1',
    deviceId: 12,
    subjectTrackId: 'secret-track-1',
    at: T0 - 5_000,
    width: over.frame?.width ?? 2560,
    height: over.frame?.height ?? 1440,
    tracks: [
      {
        trackId: 'secret-track-1',
        className: 'person',
        confidence: 0.87,
        bbox: { x: 0.41, y: 0.22, w: 0.1, h: 0.35 },
      },
      { trackId: 'secret-track-2', className: 'dog', bbox: { x: 0.1, y: 0.6, w: 0.1, h: 0.1 } },
    ],
    zones: [
      {
        id: 'z1',
        name: 'Driveway',
        polygon: [
          { x: 0.1, y: 0.5 },
          { x: 0.6, y: 0.5 },
          { x: 0.6, y: 1 },
        ],
      },
    ],
    trail: (over.trail ?? []).map(([dt, x, y]) => ({
      timestamp: T0 - 5_000 + dt,
      bbox: { x, y, w: 0.1, h: 0.35 },
    })),
    now: T0,
    // Hub-only (planning#1650): the fixture below has none of it.
    subjectJudged: { seen: { by: 'detector', at: T0, score: 0.87, nodeId: 'secret-node' } },
  }).row
  await sets.ensure(built, over.frame?.jpeg ?? FRAME)
  const texts = new NcTextCatalog()
  const marked: string[] = []
  const answerDeps: NcReviewAnswerDeps = {
    sets,
    markTrackForRetrain: async ({ trackId }) => {
      marked.push(trackId)
      return trackId === 'secret-track-2'
        ? { ok: false as const, reason: 'budget' as const }
        : { ok: true as const }
    },
    addVerdictFrameFromBytes: async () => ({ ok: true as const }),
    verdicts: { record: async () => undefined },
    texts,
    logger: makeSilentLogger(),
    now: () => T0,
  }
  const index = new NcDeliveryIndex(() => T0)
  const ref = index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: over.cameraDeviceId ?? 12,
    media: [],
    ...(over.withSet === false ? {} : { reviewSetId: built.id }),
  })
  const accessed: string[] = []
  const handler = createReviewHandler({
    index,
    review: () =>
      over.unloaded === true
        ? null
        : {
            get: (id) => sets.get(id),
            readFrame: (row) => sets.readFrame(row),
            answer: (setId, boxId, answerId, by, facts) =>
              answerBox(answerDeps, setId, boxId, answerId, by, facts),
            texts,
          },
    hub: {
      camera: async () => over.camera ?? 'ok',
      mayAccess:
        over.mayAccess ??
        (async (_d, userId) => {
          accessed.push(userId)
          return true
        }),
    },
    logger: log.logger,
    ...(over.frameStallMs === undefined ? {} : { frameStallMs: over.frameStallMs }),
  })
  return {
    log,
    handler,
    index,
    ref,
    sets,
    setId: built.id,
    accessed,
    marked,
    path: reviewPathOf(ref),
  }
}

describe('GET review/<dlv>', () => {
  const readFixture = (name: string): unknown =>
    JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
  const walked = () =>
    setup({
      trail: [
        [-3000, 0.75, 0.31],
        [-2000, 0.6123456, 0.28],
        [-1000, 0.5, 0.24],
        [2000, 0.3, 0.24],
        [4000, 0.2, 0.3],
      ],
    })

  it('answers exactly the shared fixture: labels beside the answers, the path and what follows it', async () => {
    const h = await walked()
    const reply = await call(h.handler, `/${h.ref}`, 'ann')
    // The delivery reference is random: the fixture holds a fixed one.
    const body: unknown = JSON.parse(reply.raw.toString('utf8').replaceAll(h.ref, 'dlv_fixture'))
    expect(body).toEqual(readFixture('review-set-with-labels.json'))
  })

  it('without the new optional fields it is, to the byte of the fixture, what an older app reads', async () => {
    const h = await walked()
    const reply = await call(h.handler, `/${h.ref}`, 'ann')
    const { pathAfter, ...rest } = reply.body
    expect(pathAfter).toBeDefined()
    const boxes = (reply.body['boxes'] as Record<string, unknown>[]).map(({ labels, ...box }) => {
      expect(labels).toBeDefined()
      return box
    })
    const older: unknown = JSON.parse(
      JSON.stringify({ ...rest, boxes }).replaceAll(h.ref, 'dlv_fixture'),
    )
    expect(older).toEqual(readFixture('review-set-with-path.json'))
  })

  it('has no path key when the subject left no trail', async () => {
    const h = await setup()
    const { body } = await call(h.handler, `/${h.ref}`, 'ann')
    expect(body).not.toHaveProperty('path')
    expect(body).not.toHaveProperty('pathAfter')
  })

  it('lists the boxes with their answers, in fractions, and leaks no track id', async () => {
    const h = await setup()
    const reply = await call(h.handler, `/${h.ref}`, 'ann')
    expect(reply.status).toBe(200)
    const text = reply.raw.toString('utf8')
    expect(text).not.toContain('secret-track')
    expect(reply.body).toMatchObject({
      v: 1,
      deviceId: 12,
      at: T0 - 5_000,
      frame: { path: `${h.path}/frame`, width: 2560, height: 1440 },
      subjectBoxId: 'b1',
      zones: [
        {
          id: 'z1',
          name: 'Driveway',
          points: [
            [0.1, 0.5],
            [0.6, 0.5],
            [0.6, 1],
          ],
        },
      ],
    })
    const boxes = reply.body['boxes'] as {
      id: string
      class: string
      score: number | null
      answers: { id: string }[]
      answered: unknown
    }[]
    expect(boxes.map((b) => [b.id, b.class])).toEqual([
      ['b1', 'person'],
      ['b2', 'dog'],
    ])
    expect(boxes[0]?.score).toBe(0.87)
    expect(boxes[0]?.answers.map((a) => a.id)).toEqual([
      'correct',
      'wrong',
      'wrong-as:vehicle',
      'wrong-as:animal',
      'wrong-as:package',
      'box-off',
    ])
    expect(boxes[0]?.answered).toBeNull()
  })

  it('serves the clean frame as a private JPEG', async () => {
    const h = await setup()
    const reply = await call(h.handler, `/${h.ref}/frame`, 'ann')
    expect(reply.status).toBe(200)
    expect(reply.type).toBe('image/jpeg')
    expect(reply.cache).toBe('private, no-store')
    expect(reply.raw.equals(FRAME)).toBe(true)
  })
})

describe('GET review/<dlv>/frame?w= (planning#1634)', () => {
  /** A camera-sized picture with detail in it: a flat one would weigh nothing at any size. */
  async function photo(width: number, height: number): Promise<Buffer> {
    const cell = 6
    const grain = await sharp({
      create: {
        width: Math.ceil(width / cell),
        height: Math.ceil(height / cell),
        channels: 3,
        background: { r: 110, g: 120, b: 105 },
        noise: { type: 'gaussian', mean: 120, sigma: 45 },
      },
    })
      .png()
      .toBuffer()
    return sharp(grain).resize(width, height, { fit: 'fill' }).jpeg({ quality: 95 }).toBuffer()
  }

  const sends = (h: Awaited<ReturnType<typeof setup>>) =>
    h.log.entries.filter((e) => e.message.startsWith('review frame'))

  it('answers a picture no wider than asked, same shape, a fraction of the bytes, and logs it', async () => {
    const jpeg = await photo(3840, 2160)
    const h = await setup({ frame: { jpeg, width: 3840, height: 2160 } })
    const reply = await call(h.handler, `/${h.ref}/frame?w=1280`, 'ann')
    expect(reply.status).toBe(200)
    expect(reply.type).toBe('image/jpeg')
    expect(reply.cache).toBe('private, no-store')
    const meta = await sharp(reply.raw).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1280, 720])
    expect(reply.raw.length).toBeLessThan(jpeg.length / 4)
    expect(sends(h)).toEqual([
      {
        level: 'info',
        message: 'review frame sent',
        extras: {
          tags: { deviceId: 12 },
          meta: {
            userId: 'ann',
            bytes: reply.raw.length,
            width: 1280,
            sourceBytes: jpeg.length,
            sourceWidth: 3840,
            durationMs: expect.any(Number),
          },
        },
      },
    ])
  })

  it('without w sends the stored bytes, untouched', async () => {
    const jpeg = await photo(1920, 1080)
    const h = await setup({ frame: { jpeg, width: 1920, height: 1080 } })
    const reply = await call(h.handler, `/${h.ref}/frame`, 'ann')
    expect(reply.raw.equals(jpeg)).toBe(true)
    expect(sends(h)[0]?.extras?.meta).toMatchObject({ width: 1920, bytes: jpeg.length })
  })

  it('never enlarges: a frame no wider than the ask goes out untouched', async () => {
    const jpeg = await photo(640, 360)
    const h = await setup({ frame: { jpeg, width: 640, height: 360 } })
    const reply = await call(h.handler, `/${h.ref}/frame?w=1280`, 'ann')
    expect(reply.raw.equals(jpeg)).toBe(true)
  })

  it('snaps an ask up to a fixed width, and caps it: 300 is 320, 5000 is 1280', async () => {
    const jpeg = await photo(1920, 1080)
    const h = await setup({ frame: { jpeg, width: 1920, height: 1080 } })
    const widthOf = async (w: string) =>
      (await sharp((await call(h.handler, `/${h.ref}/frame?w=${w}`, 'ann')).raw).metadata()).width
    expect(await widthOf('300')).toBe(320)
    expect(await widthOf('5000')).toBe(1280)
  })

  it('a tall picture keeps its shape', async () => {
    const jpeg = await photo(1080, 1920)
    const h = await setup({ frame: { jpeg, width: 1080, height: 1920 } })
    const reply = await call(h.handler, `/${h.ref}/frame?w=480`, 'ann')
    const meta = await sharp(reply.raw).metadata()
    expect([meta.width, meta.height]).toEqual([480, 853])
  })

  it.each([
    'w=0',
    'w=-5',
    'w=12.5',
    'w=wide',
    'w=',
    'w=320&w=640',
  ])('refuses %s with 400 invalid-width', async (query) => {
    const h = await setup()
    const reply = await call(h.handler, `/${h.ref}/frame?${query}`, 'ann')
    expect(reply.status).toBe(400)
    expect(reply.body['reason']).toBe('invalid-width')
  })

  it('judges the caller before the width: a stranger is told unknown, whatever w says', async () => {
    const h = await setup()
    expect((await call(h.handler, `/${h.ref}/frame?w=wide`, 'bob')).status).toBe(404)
    expect((await call(h.handler, `/${h.ref}/frame?w=wide`, null)).status).toBe(401)
  })

  it('the boxes are the same fractions whatever size the picture was fetched at', async () => {
    const jpeg = await photo(3840, 2160)
    const h = await setup({ frame: { jpeg, width: 3840, height: 2160 } })
    const before = await call(h.handler, `/${h.ref}`, 'ann')
    await call(h.handler, `/${h.ref}/frame?w=320`, 'ann')
    const after = await call(h.handler, `/${h.ref}`, 'ann')
    expect(after.body).toEqual(before.body)
    expect(after.body['boxes']).toMatchObject([{ bbox: { x: 0.41, y: 0.22, w: 0.1, h: 0.35 } }, {}])
  })

  it('a picture that cannot be resized goes out as it is, and says so', async () => {
    const h = await setup()
    const reply = await call(h.handler, `/${h.ref}/frame?w=640`, 'ann')
    expect(reply.status).toBe(200)
    expect(reply.raw.equals(FRAME)).toBe(true)
    expect(sends(h).map((e) => [e.level, e.message])).toEqual([
      ['warn', 'review frame resize failed, the original is served'],
      ['info', 'review frame sent'],
    ])
  })

  it('a reader that takes nothing is cut, and the log says how much it took (D447)', async () => {
    const jpeg = Buffer.alloc(48 * 1024 * 1024, 7)
    const h = await setup({ frame: { jpeg, width: 3840, height: 2160 }, frameStallMs: 150 })
    server = createServer((req, res) => void h.handler(req, res))
    await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    const socket = connect(address.port, '127.0.0.1')
    socket.on('error', () => undefined)
    socket.pause()
    socket.write(`GET /${h.ref}/frame HTTP/1.1\r\nhost: x\r\n${CALLER_USER_ID_HEADER}: ann\r\n\r\n`)
    await expect.poll(() => sends(h).length, { timeout: 5_000 }).toBe(1)
    socket.destroy()
    const line = sends(h)[0]
    expect(line?.message).toBe('review frame not delivered')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 12 }, meta: { reason: 'stalled' } })
  })
})

describe('refusals, the same on GET, frame and POST', () => {
  const routes: readonly [string, 'GET' | 'POST', string?][] = [
    ['', 'GET'],
    ['/frame', 'GET'],
    ['', 'POST', '{"answers":[{"boxId":"b1","answerId":"correct"}]}'],
  ]

  it('a frame that cannot be read is 503 unavailable, never expired: the set still lives', async () => {
    const h = await setup()
    blobs.clear()
    const reply = await call(h.handler, `/${h.ref}/frame`, 'ann')
    expect(reply.status).toBe(503)
    expect(reply.body['reason']).toBe('unavailable')
  })

  it('an owner who lost access to the camera gets 403 no-access, and nothing is answered', async () => {
    const h = await setup({ mayAccess: async () => false })
    for (const [suffix, method, body] of routes) {
      const reply = await call(h.handler, `/${h.ref}${suffix}`, 'ann', method, body)
      expect([suffix, reply.status, reply.body['reason']]).toEqual([suffix, 403, 'no-access'])
    }
    expect(h.marked).toEqual([])
  })

  it('access is judged before a disabled camera; a removed camera stays 409 (planning#1499)', async () => {
    const lost = await setup({ camera: 'camera-disabled', mayAccess: async () => false })
    const reply = await call(lost.handler, `/${lost.ref}`, 'ann')
    expect([reply.status, reply.body['reason']]).toEqual([403, 'no-access'])
    // A removed camera has no ownership to judge: its answer is 409 whatever the access read says.
    const gone = await setup({ camera: 'camera-gone', mayAccess: async () => false })
    const goneReply = await call(gone.handler, `/${gone.ref}`, 'ann')
    expect([goneReply.status, goneReply.body['reason']]).toEqual([409, 'camera-gone'])
  })

  it('a stranger is told unknown, as an unknown reference is', async () => {
    const h = await setup()
    for (const [suffix, method, body] of routes) {
      const stranger = await call(h.handler, `/${h.ref}${suffix}`, 'bob', method, body)
      expect([stranger.status, stranger.body['reason']]).toEqual([404, 'unknown'])
    }
    const bogus = await call(h.handler, '/dlv_nope', 'ann')
    expect([bogus.status, bogus.body['reason']]).toEqual([404, 'unknown'])
    expect(h.accessed).toEqual([])
  })

  it('no caller is 401; an extra segment, a delivery with no set and a camera id of 0 are unknown', async () => {
    const h = await setup()
    expect((await call(h.handler, `/${h.ref}`, null)).status).toBe(401)
    expect((await call(h.handler, `/${h.ref}/x`, 'ann')).body['reason']).toBe('unknown')
    const noSet = await setup({ withSet: false })
    expect((await call(noSet.handler, `/${noSet.ref}`, 'ann')).body['reason']).toBe('unknown')
    const noCam = await setup({ cameraDeviceId: 0 })
    expect((await call(noCam.handler, `/${noCam.ref}`, 'ann')).body['reason']).toBe('unknown')
  })

  it('a gone or disabled camera is 409, a vanished set is 404 expired, an unloaded node is 503', async () => {
    for (const camera of ['camera-gone', 'camera-disabled'] as const) {
      const h = await setup({ camera })
      const reply = await call(h.handler, `/${h.ref}`, 'ann')
      expect([reply.status, reply.body['reason']]).toEqual([409, camera])
    }
    const h = await setup()
    const orphan = h.index.register({
      deliveryId: 'd2',
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      media: [],
      reviewSetId: 'no-such-set',
    })
    const expired = await call(h.handler, `/${orphan}`, 'ann')
    expect([expired.status, expired.body['reason']]).toEqual([404, 'expired'])
    const unloaded = await setup({ unloaded: true })
    const down = await call(unloaded.handler, `/${unloaded.ref}`, 'ann')
    expect([down.status, down.body['reason']]).toEqual([503, 'unavailable'])
  })

  it('a failed access read is 503, never no-access', async () => {
    const h = await setup({
      mayAccess: async () => {
        throw new Error('auth down')
      },
    })
    const reply = await call(h.handler, `/${h.ref}`, 'ann')
    expect([reply.status, reply.body['reason']]).toEqual([503, 'unavailable'])
  })
})

const BAD_FLAG = '{"answers":[{"boxId":"b1","answerId":"correct","boxOff":"yes"}]}'

describe('POST review/<dlv>', () => {
  it('answers each box on its own: one saved, one refused, and the first answer stands', async () => {
    const h = await setup()
    const post = (answers: object[]) =>
      call(h.handler, `/${h.ref}`, 'ann', 'POST', JSON.stringify({ answers }))
    const first = await post([
      { boxId: 'b1', answerId: 'correct' },
      { boxId: 'b2', answerId: 'wrong' },
      { boxId: 'b9', answerId: 'correct' },
      { boxId: 'b1', answerId: 'wrong' },
    ])
    expect(first.status).toBe(200)
    const results = first.body['results'] as {
      boxId: string
      status: string
      reason?: string
      answered?: { answerId: string }
    }[]
    expect(results.map((r) => [r.boxId, r.status, r.reason])).toEqual([
      ['b1', 'saved', undefined],
      ['b2', 'refused', 'budget-full'],
      ['b9', 'refused', 'unknownBox'],
      ['b1', 'already', undefined],
    ])
    expect(results[0]?.answered?.answerId).toBe('correct')
    const again = await post([{ boxId: 'b1', answerId: 'wrong' }])
    expect(
      (again.body['results'] as { status: string; answered: { answerId: string } }[])[0],
    ).toMatchObject({
      status: 'already',
      answered: { answerId: 'correct' },
    })
    const view = await call(h.handler, `/${h.ref}`, 'ann')
    const boxes = view.body['boxes'] as { answered: { answerId: string } | null }[]
    expect(boxes[0]?.answered?.answerId).toBe('correct')
    expect(boxes[1]?.answered).toBeNull()
  })

  it('takes boxOff and untouched, returns boxOff with words for both, and keeps untouched to itself', async () => {
    const h = await setup()
    const post = (answers: object[]) =>
      call(h.handler, `/${h.ref}`, 'ann', 'POST', JSON.stringify({ answers }))
    const reply = await post([{ boxId: 'b1', answerId: 'wrong-as:squirrel', boxOff: true }])
    const both = { answerId: 'wrong-as:squirrel', text: 'It is: Squirrel, box imprecise' }
    expect(reply.body['results']).toEqual([
      {
        boxId: 'b1',
        status: 'saved',
        text: both.text,
        answered: { ...both, at: T0, boxOff: true },
      },
    ])
    const seen = (await call(h.handler, `/${h.ref}`, 'ann')).body['boxes'] as {
      answered: unknown
    }[]
    expect(seen[0]?.answered).toEqual({ ...both, at: T0, boxOff: true })

    const silent = await setup()
    const sent = await call(
      silent.handler,
      `/${silent.ref}`,
      'ann',
      'POST',
      '{"answers":[{"boxId":"b1","answerId":"correct","untouched":true}]}',
    )
    const plain = { answerId: 'correct', at: T0, text: 'Correct' }
    expect(sent.body['results']).toEqual([
      { boxId: 'b1', status: 'saved', text: 'Correct', answered: plain },
    ])
    expect((await silent.sets.get(silent.setId))?.boxes[0]?.answered?.untouched).toBe(true)
    const view = (await call(silent.handler, `/${silent.ref}`, 'ann')).body['boxes'] as {
      answered: unknown
    }[]
    expect(view[0]?.answered).toEqual(plain)
  })

  it('refuses a body that is too large (413) or malformed (400) and answers nothing', async () => {
    const h = await setup()
    const big = JSON.stringify({
      answers: [{ boxId: 'b1', answerId: 'x'.repeat(REVIEW_POST_MAX_BYTES) }],
    })
    expect((await call(h.handler, `/${h.ref}`, 'ann', 'POST', big)).status).toBe(413)
    for (const bad of [
      'not json',
      '{}',
      '{"answers":[]}',
      '{"answers":[{"boxId":"b1"}]}',
      BAD_FLAG,
    ]) {
      expect((await call(h.handler, `/${h.ref}`, 'ann', 'POST', bad)).status).toBe(400)
    }
    expect(h.marked).toEqual([])
  })
})
