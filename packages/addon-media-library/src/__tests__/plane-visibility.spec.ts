import { mkdirSync, realpathSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { createAddonDataPlaneFacility, proxyToUpstream } from '@dominevo/server/system'
import {
  type AddonDataPlaneEndpoint,
  appRootId,
  type FeatureCatalog,
  type GrantItem,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ACCESS_MAX_AGE_MS } from '../block-set.js'
import type { LibraryDb } from '../db.js'
import { createFilePlaneHandler } from '../file-plane.js'
import { createImagePlaneHandler } from '../img-plane.js'
import { LibraryStore } from '../library-store.js'
import { createLinkMakers, LINK_MAKERS_MAX_AGE_MS } from '../link-makers.js'
import { MEDIA_FEATURE, type MediaAccount } from '../notifications/people.js'
import { forPerson, noLongerServed, type PersonPlaneHandler } from '../plane-access.js'
import { mintPlaybackLinksFor } from '../playback-link.js'
import { createLinkPlaneHandler } from '../playback-link-plane.js'
import { BLOCKS, FILES, ITEMS } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { createSubtitlePlaneHandler } from '../subtitle-plane.js'
import { createTrickplayPlaneHandler } from '../trickplay-plane.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, type RealDb, type RecordingLogger, recordingLogger } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const EPISODE = 'arr-series:e:101'
const SERIES = 'arr-series:s:1'
const MISSING = 'arr-movies:m:404'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const NOW = 1_700_000_000_000

const person = (userId: string, admin = '0'): Record<string, string> => ({
  'x-dominevo-user': userId,
  'x-dominevo-user-id': userId,
  'x-dominevo-user-admin': admin,
})

const MEDIA_ENTRY = {
  ...{ app: 'media', addonId: 'media-library', defaultRoles: ['viewer' as const] },
  label: { key: 'media', fallback: 'Media' },
}
const CATALOG: FeatureCatalog = [
  { ...MEDIA_ENTRY, kind: 'app-root', id: appRootId('media') },
  { ...MEDIA_ENTRY, kind: 'feature', id: MEDIA_FEATURE },
]
const WITHOUT_MEDIA: MediaAccount['scopes'] = [
  { type: 'grants', items: [{ kind: 'feature', featureId: MEDIA_FEATURE, effect: 'revoke' }] },
]
const account = (id: string, more: Partial<MediaAccount> = {}): MediaAccount => ({
  ...{ id, isAdmin: false, disabled: false, scopes: [{ type: 'grants', items: [] }] },
  ...more,
})

interface Rig {
  readonly store: LibraryStore
  readonly logger: RecordingLogger
  /** Reads of the block rows since the start. */
  readonly blockReads: () => number
  readonly imageFetches: () => number
  /** Keep every image request at its entry to the plane until released; `reached(n)`: n are waiting. */
  readonly holdImageLookups: () => {
    readonly reached: (count: number) => Promise<void>
    readonly release: () => void
  }
  /** The next `reads` reads of the block rows fail. */
  readonly breakBlockReads: (reads: number) => void
  /** Writes of the block rows this process was never told about. */
  readonly unseen: { writes: number }
  /** The accounts the hub answers; `null` is a directory that cannot be read. */
  readonly accounts: { list: readonly MediaAccount[] | null; reads: number; features: boolean }
  /** Make the film's file this long. */
  readonly growMovie: (bytes: number) => void
  readonly clock: { now: number }
  /** A request through the hub's real proxy to the addon's real listener, as whom the hub verified. */
  readonly get: (
    path: string,
    verified: Record<string, string>,
    sent?: Record<string, string>,
  ) => Promise<Response>
  readonly db: LibraryDb
}

describe('a title hidden from a person cannot be fetched by them, over the real store and listener', () => {
  let real: RealDb
  let hub: Server
  let dispose: () => Promise<void>
  let rig: Rig

  beforeEach(async () => {
    real = await openRealDb()
    const logger = recordingLogger()
    await new LibraryStore(real.db, logger).init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)

    // Real files behind the scanned rows.
    const root = join(realpathSync(real.dir), 'library')
    mkdirSync(root)
    for (const [id, name] of [
      [MOVIE, 'movie'],
      [EPISODE, 'episode'],
    ] as const) {
      const path = join(root, `${name}.mkv`)
      writeFileSync(path, Buffer.alloc(1000, 7))
      writeFileSync(join(root, `${name}.en.srt`), '1\n00:00:01,000 --> 00:00:02,000\nhello\n')
      const [item] = await real.db.query(ITEMS, { where: { id } })
      const [file] = await real.db.query(FILES, { where: { path: String(item?.['filePath']) } })
      await real.db.upsertMany(FILES, ['path'], [{ ...file, path }])
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [{ ...item, filePath: path, posterSource: 'https://img.example/p.jpg' }],
      )
    }
    const sprite = join(root, 'sprite.jpg')
    writeFileSync(sprite, JPEG)

    let blockReads = 0
    let imageFetches = 0
    let broken = 0
    const unseen = { writes: 0 }
    let arrived = 0
    let gate: Promise<void> = Promise.resolve()
    const db: LibraryDb = {
      ...real.db,
      versions: {
        of: (collection) =>
          real.db.versions.of(collection) - (collection === BLOCKS ? unseen.writes : 0),
      },
      query: async (collection, filter, columns) => {
        if (collection === BLOCKS) {
          blockReads += 1
          if (broken > 0) {
            broken -= 1
            throw new Error('store unreachable')
          }
        }
        return real.db.query(collection, filter, columns)
      },
    }
    const clock = { now: NOW }
    const accounts: Rig['accounts'] = {
      list: [account('ann'), account('bob'), account('root', { isAdmin: true })],
      features: true,
      reads: 0,
    }
    const store = new LibraryStore(
      db,
      logger,
      () => 'en',
      () => clock.now,
    )
    const roots = async (): Promise<readonly string[]> => [root]
    const mayUseMedia = createLinkMakers(
      {
        accounts: async () => {
          accounts.reads += 1
          if (accounts.list === null) throw new Error('directory unreachable')
          return accounts.list
        },
        features: async () => {
          if (!accounts.features) throw new Error('catalog unreachable')
          return { catalog: CATALOG, roleOverrides: {} }
        },
      },
      () => clock.now,
    )
    const access = {
      ruleFor: (userId: string) => store.ruleFor(userId),
      mayUseMedia,
      logger,
    }
    const file = createFilePlaneHandler({
      lookup: async (itemId, userId) => (await store.playableFile(userId, itemId))?.path ?? null,
      becameHidden: noLongerServed({
        mayUseMedia,
        becameHidden: (itemId, userId) => store.becameHidden(userId, itemId),
      }),
      recheckMs: 20,
      roots,
      logger,
    })
    const subtitle = createSubtitlePlaneHandler({
      sidecars: (itemId, userId) => store.subtitleSidecars(userId, itemId),
      roots,
      logger,
    })
    const arriving =
      (handler: PersonPlaneHandler): PersonPlaneHandler =>
      (req, res, userId) => {
        const answer = handler(req, res, userId)
        arrived += 1
        return answer
      }
    const endpoints: AddonDataPlaneEndpoint[] = []
    const facility = createAddonDataPlaneFacility({
      addonId: 'media-library',
      logger,
      sink: { set: (_id, eps) => endpoints.splice(0, endpoints.length, ...eps) },
    })
    dispose = () => facility.dispose()
    const serve = facility.dataPlane.serve
    await serve({ prefix: 'file', access: 'viewer', handler: forPerson(access, file) })
    await serve({ prefix: 'subtitle', access: 'viewer', handler: forPerson(access, subtitle) })
    await serve({
      prefix: 'trickplay',
      access: 'viewer',
      handler: forPerson(
        access,
        createTrickplayPlaneHandler({
          source: (itemId, userId) => store.trickplaySource(userId, itemId),
          cache: { fileFor: async () => sprite },
          roots,
          logger,
        }),
      ),
    })
    await serve({
      prefix: 'img',
      access: 'viewer',
      handler: forPerson(
        access,
        arriving(
          createImagePlaneHandler({
            source: async (itemId, which, userId) => {
              await gate
              return store.imageSource(userId, itemId, which)
            },
            fetchRemote: async () => {
              imageFetches += 1
              await new Promise((done) => setTimeout(done, 40))
              return JPEG
            },
            roots,
            arrSource: async () => null,
            cacheDir: join(real.dir, 'cache'),
            fetchImage: async () => JPEG,
            grabFrame: async () => JPEG,
            logger,
          }),
        ),
      ),
    })
    await serve({
      prefix: 'link',
      access: 'public',
      handler: createLinkPlaneHandler({
        ...access,
        secret: async () => 'secret',
        now: () => clock.now,
        makerIsActive: mayUseMedia,
        file,
        subtitle,
      }),
    })
    const verified = new Map<string, Record<string, string>>()
    let sequence = 0
    hub = createServer((clientReq, clientRes) => {
      proxyToUpstream({
        baseUrl: endpoints[0]?.baseUrl ?? '',
        secret: endpoints[0]?.secret ?? '',
        principalHeaders: verified.get(String(clientReq.headers['x-test-request'])) ?? {},
        upstreamPath: clientReq.url ?? '/',
        clientReq,
        clientRes,
      })
    })
    await new Promise<void>((done) => hub.listen(0, '127.0.0.1', done))
    const address = hub.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    rig = {
      store,
      logger,
      db,
      blockReads: () => blockReads,
      imageFetches: () => imageFetches,
      holdImageLookups: () => {
        arrived = 0
        let release: () => void = () => undefined
        gate = new Promise((done) => {
          release = done
        })
        return {
          reached: async (count) => {
            while (arrived < count) await new Promise((done) => setTimeout(done, 1))
          },
          release,
        }
      },
      accounts,
      clock,
      unseen,
      growMovie: (bytes) => truncateSync(join(root, 'movie.mkv'), bytes),
      breakBlockReads: (value) => {
        broken = value
      },
      get: (path, as, sent = {}) => {
        sequence += 1
        verified.set(String(sequence), as)
        return fetch(`http://127.0.0.1:${port}${path}`, {
          headers: { ...sent, 'x-test-request': String(sequence) },
        })
      },
    }
  })

  afterEach(async () => {
    hub.closeAllConnections()
    await new Promise<void>((done) => hub.close(() => done()))
    await dispose()
    real.close()
  })

  /** The id of the item's one subtitle; a made-up one for an item that has none. */
  const sidecarOf = async (itemId: string): Promise<string> =>
    (await rig.store.subtitleSidecars('nobody-is-blocked', itemId))[0]?.id ?? '0123456789'

  const PLANES: readonly (readonly [string, (itemId: string) => string | Promise<string>])[] = [
    ['file', (itemId) => `/file/${itemId}`],
    ['subtitle', async (itemId) => `/subtitle/${itemId}/${await sidecarOf(itemId)}`],
    ['trickplay', (itemId) => `/trickplay/${itemId}/sprite-0.jpg`],
    ['img', (itemId) => `/img/${itemId}/poster`],
  ]

  const linksOf = async (userId: string, itemId: string) =>
    (
      await mintPlaybackLinksFor(
        { store: rig.store, signer: { secret: async () => 'secret', now: () => NOW } },
        userId,
        itemId,
      )
    )?.links ?? null
  const relative = (link: string): string => link.replace('/addon/media-library', '')

  it.each(
    PLANES,
  )('%s: 404 as if it were missing for the blocked, bytes for the others', async (_n, path) => {
    expect((await rig.get(await path(MOVIE), person('ann'))).status).toBe(200)
    await rig.store.setItemBlocks(MOVIE, ['ann'])
    const hidden = await rig.get(await path(MOVIE), person('ann'))
    const missing = await rig.get(await path(MISSING), person('ann'))
    expect([hidden.status, await hidden.text()]).toEqual([404, ''])
    expect([missing.status, await missing.text()]).toEqual([404, ''])
    const names = (response: Response): string[] => [...response.headers.keys()]
    expect(names(hidden)).toEqual(names(missing))
    expect((await rig.get(await path(MOVIE), person('bob'))).status).toBe(200)
    await rig.store.setItemBlocks(MOVIE, [])
    expect((await rig.get(await path(MOVIE), person('ann'))).status).toBe(200)
  })

  it.each(PLANES)('%s: a hidden series hides its episodes', async (_n, path) => {
    await rig.store.setItemBlocks(SERIES, ['ann'])
    expect((await rig.get(await path(EPISODE), person('ann'))).status).toBe(404)
    expect((await rig.get(await path(EPISODE), person('bob'))).status).toBe(200)
  })

  it.each(PLANES)('%s: an age limit closes it for that person alone', async (_n, path) => {
    // The scanned titles carry no rating: under a limit none of them is served.
    await rig.store.ageLimits.set('ann', { maxAge: 18 })
    for (const itemId of [MOVIE, EPISODE])
      expect((await rig.get(await path(itemId), person('ann'))).status, itemId).toBe(404)
    expect((await rig.get(await path(MOVIE), person('bob'))).status).toBe(200)
    await rig.store.ageLimits.set('ann', { showUnrated: true })
    for (const itemId of [MOVIE, EPISODE])
      expect((await rig.get(await path(itemId), person('ann'))).status, itemId).toBe(200)
    await rig.store.ageLimits.set('ann', { showUnrated: false })
    expect((await rig.get(await path(MOVIE), person('ann'))).status).toBe(404)
    await rig.store.ageLimits.set('ann', { maxAge: null })
    expect((await rig.get(await path(MOVIE), person('ann'))).status).toBe(200)
  })

  it.each(PLANES)('%s: forged headers do not change who is asking', async (_n, path) => {
    await rig.store.setItemBlocks(MOVIE, ['ann'])
    const forged = person('bob', '1')
    expect((await rig.get(await path(MOVIE), person('ann'), forged)).status).toBe(404)
    // The hub verified nobody: a forged person is not somebody.
    expect((await rig.get(await path(MOVIE), {}, forged)).status).toBe(404)
  })

  it.each(
    PLANES,
  )('%s: a share link is not a person, even one minted by an admin', async (_n, path) => {
    const link = {
      ...person('root', '1'),
      'x-dominevo-share-kind': 'grid-view',
      'x-dominevo-share-devices': '1',
    }
    expect((await rig.get(await path(MOVIE), link)).status).toBe(404)
  })

  it('the block applies to an administrator the same way the lists do', async () => {
    await rig.store.setItemBlocks(MOVIE, ['root'])
    expect((await rig.get(`/file/${MOVIE}`, person('root', '1'))).status).toBe(404)
  })

  it.each(
    PLANES,
  )('%s: a title whose hidden-title row names no person is served to nobody, the rest is', async (_n, path) => {
    const links = await linksOf('ann', MOVIE)
    await rig.store.setItemBlocks(MOVIE, ['[]'])
    for (const who of [person('ann'), person('root', '1')]) {
      expect((await rig.get(await path(MOVIE), who)).status).toBe(404)
      expect((await rig.get(`/img/${EPISODE}/poster`, who)).status).toBe(200)
    }
    expect((await rig.get(relative(links?.video ?? ''), {})).status).toBe(404)
    expect(await linksOf('ann', MOVIE)).toBeNull()
  })

  it('an unreadable block set serves nothing, says so in the log, and recovers', async () => {
    rig.breakBlockReads(Number.POSITIVE_INFINITY)
    for (const id of [MOVIE, MISSING]) {
      const answer = await rig.get(`/file/${id}`, person('ann'))
      expect(answer.status).toBe(503)
      expect(answer.headers.get('retry-after')).toBe('5')
    }
    expect(
      rig.logger.lines.filter((line) => line.level === 'warn').map((l) => l.message),
    ).toContain('media request refused: what this person may see cannot be read')
    rig.breakBlockReads(0)
    expect((await rig.get(`/file/${MOVIE}`, person('ann'))).status).toBe(200)
  })

  it('many Range requests read the block rows once; a write by anyone is seen by the next one', async () => {
    const range = { Range: 'bytes=0-9' }
    for (let i = 0; i < 10; i += 1)
      expect((await rig.get(`/file/${MOVIE}`, person('ann'), range)).status).toBe(206)
    expect(rig.blockReads()).toBe(1)
    // Not through setItemBlocks: the import writes the collection itself.
    await rig.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [{ userId: 'ann', itemId: MOVIE, blockedAt: 1 }],
    )
    expect((await rig.get(`/file/${MOVIE}`, person('ann'), range)).status).toBe(404)
    expect(rig.blockReads()).toBe(2)
  })

  it('a blocked person never joins the image lookup or load of an allowed one', async () => {
    await rig.store.setItemBlocks(MOVIE, ['ann'])
    // Both lookups run at the same time: the second starts while the first is held.
    const held = rig.holdImageLookups()
    const first = rig.get(`/img/${MOVIE}/poster`, person('bob'))
    await held.reached(1)
    const second = rig.get(`/img/${MOVIE}/poster`, person('ann'))
    await held.reached(2)
    held.release()
    expect((await second).status).toBe(404)
    expect((await first).status).toBe(200)

    const allowed = rig.get(`/img/${EPISODE}/poster`, person('bob'))
    await rig.store.setItemBlocks(SERIES, ['ann'])
    while (rig.imageFetches() === 1) await new Promise((done) => setTimeout(done, 1))
    const blocked = await rig.get(`/img/${EPISODE}/poster`, person('ann'))
    expect(blocked.status).toBe(404)
    expect((await allowed).status).toBe(200)
    expect(rig.imageFetches()).toBe(2)
  })

  it('whoever stays blocked is blocked at every moment of a new choice', async () => {
    await rig.store.setItemBlocks(MOVIE, ['ann', 'cy'])
    const seen: number[] = []
    const store = new LibraryStore(
      {
        ...rig.db,
        upsertMany: async (...args) => {
          seen.push(await rig.db.count(BLOCKS, { where: { itemId: MOVIE, userId: 'ann' } }))
          await rig.db.upsertMany(...args)
        },
        deleteWhere: async (...args) => {
          const removed = await rig.db.deleteWhere(...args)
          seen.push(await rig.db.count(BLOCKS, { where: { itemId: MOVIE, userId: 'ann' } }))
          return removed
        },
      },
      rig.logger,
    )
    await store.setItemBlocks(MOVIE, ['ann', 'bob'])
    expect(seen).toEqual([1, 1])
    const users = (await store.listBlocks()).map((row) => row.userId)
    expect(users.toSorted()).toEqual(['ann', 'bob'])
  })

  it('two choices for one title made at the same time leave the later one, never both', async () => {
    await Promise.all([
      rig.store.setItemBlocks(MOVIE, ['ann']),
      rig.store.setItemBlocks(MOVIE, ['bob']),
    ])
    expect((await rig.store.listBlocks()).map((row) => row.userId)).toEqual(['bob'])
  })

  it('a block that reached the store unseen is noticed within the maximum age', async () => {
    expect((await rig.get(`/file/${MOVIE}`, person('ann'))).status).toBe(200)
    // A write whose caller timed out: it lands later and nothing here counts it.
    const known = rig.db.versions.of(BLOCKS)
    await real.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [{ userId: 'ann', itemId: MOVIE, blockedAt: 1 }],
    )
    rig.unseen.writes = rig.db.versions.of(BLOCKS) - known
    rig.clock.now += ACCESS_MAX_AGE_MS
    expect((await rig.get(`/file/${MOVIE}`, person('ann'))).status).toBe(404)
  })

  describe('the right to use Media, for a signed-in person', () => {
    const ONLY_PICKED: GrantItem = { kind: 'only-granted-features' }
    const grant = (featureId: string): GrantItem => ({
      kind: 'feature',
      featureId,
      effect: 'grant',
    })
    const scopesOf = (items: GrantItem[]): MediaAccount['scopes'] => [{ type: 'grants', items }]

    it.each(PLANES)('%s: 404 as if it were missing without the right', async (_n, path) => {
      expect((await rig.get(await path(MOVIE), person('ann'))).status).toBe(200)
      rig.accounts.list = [account('ann', { scopes: WITHOUT_MEDIA }), account('bob')]
      rig.clock.now += LINK_MAKERS_MAX_AGE_MS
      const refused = await rig.get(await path(MOVIE), person('ann'))
      const missing = await rig.get(await path(MISSING), person('bob'))
      expect([refused.status, await refused.text()]).toEqual([404, ''])
      expect([...refused.headers.keys()]).toEqual([...missing.headers.keys()])
      expect((await rig.get(await path(MOVIE), person('bob'))).status).toBe(200)
    })

    it.each(
      PLANES,
    )('%s: only for a person limited to picked apps who was given Media', async (_n, path) => {
      rig.accounts.list = [
        account('ann', { scopes: scopesOf([ONLY_PICKED]) }),
        account('bob', {
          scopes: scopesOf([ONLY_PICKED, grant(appRootId('media')), grant(MEDIA_FEATURE)]),
        }),
      ]
      expect((await rig.get(await path(MOVIE), person('ann'))).status).toBe(404)
      expect((await rig.get(await path(MOVIE), person('bob'))).status).toBe(200)
    })

    it('an account that is gone or off is refused like one without the right', async () => {
      rig.accounts.list = [account('bob', { disabled: true })]
      expect((await rig.get(`/file/${MOVIE}`, person('ann'))).status).toBe(404)
      expect((await rig.get(`/file/${MOVIE}`, person('bob'))).status).toBe(404)
    })

    it('serves nothing while the accounts or the rights cannot be read, and says so', async () => {
      rig.accounts.list = null
      const unread = await rig.get(`/file/${MOVIE}`, person('ann'))
      expect([unread.status, unread.headers.get('retry-after')]).toEqual([503, '5'])
      rig.accounts.list = [account('ann')]
      expect((await rig.get(`/file/${MOVIE}`, person('ann'))).status).toBe(200)
      rig.accounts.features = false
      rig.clock.now += LINK_MAKERS_MAX_AGE_MS
      expect((await rig.get(`/img/${MOVIE}/poster`, person('ann'))).status).toBe(503)
      rig.accounts.features = true
      expect((await rig.get(`/img/${MOVIE}/poster`, person('ann'))).status).toBe(200)
      expect(rig.logger.lines.map((line) => line.message)).toContain(
        'media request refused: whether this person may use Media cannot be read',
      )
    })

    it('many Range requests read the accounts once', async () => {
      const before = rig.accounts.reads
      for (let i = 0; i < 10; i += 1)
        expect(
          (await rig.get(`/file/${MOVIE}`, person('ann'), { Range: 'bytes=0-9' })).status,
        ).toBe(206)
      expect(rig.accounts.reads - before).toBe(1)
    })
  })

  describe('a film already being sent', () => {
    /** Well over what the sockets hold, so a cut shows; small, so a busy machine still reads it all. */
    const SIZE = 32 * 1024 * 1024
    /** No byte for this long: the addon sends nothing more (the hub's proxy keeps the client waiting). */
    const IDLE_MS = 1_500
    /** Read one chunk, act, then read on: the bytes received, and whether they stopped short of the end. */
    const watch = async (
      userId: string,
      act: () => Promise<void> | void,
    ): Promise<{ readonly bytes: number; readonly cut: boolean }> => {
      rig.growMovie(SIZE)
      const answer = await rig.get(`/file/${MOVIE}`, person(userId), { Range: 'bytes=0-' })
      expect(answer.status).toBe(206)
      const reader = answer.body?.getReader()
      if (reader === undefined) throw new Error('no body')
      let bytes = (await reader.read()).value?.length ?? 0
      await act()
      // Longer than several checks: a player with a full buffer reads nothing for a while.
      await new Promise((done) => setTimeout(done, 200))
      const idle = Symbol('idle')
      for (;;) {
        let timer: NodeJS.Timeout | undefined
        const part = await Promise.race([
          reader.read().catch(() => idle),
          new Promise<typeof idle>((done) => {
            timer = setTimeout(() => done(idle), IDLE_MS)
          }),
        ])
        clearTimeout(timer)
        if (typeof part === 'symbol') return { bytes, cut: true }
        if (part.done) return { bytes, cut: false }
        bytes += part.value.length
      }
    }

    it('is cut when its title is hidden from that person', async () => {
      const seen = await watch('ann', async () => {
        await rig.store.setItemBlocks(MOVIE, ['ann'])
      })
      expect(seen.cut).toBe(true)
      expect(seen.bytes).toBeLessThan(SIZE)
      expect(rig.logger.lines.map((line) => line.message)).toContain(
        'file stream ended early: hidden',
      )
    })

    it('is cut when that person gets an age limit it does not pass', async () => {
      const seen = await watch('ann', async () => {
        await rig.store.ageLimits.set('ann', { maxAge: 6 })
      })
      expect(seen.cut).toBe(true)
    })

    it('is cut when that person loses the right to use Media', async () => {
      const seen = await watch('ann', () => {
        rig.accounts.list = [account('ann', { scopes: WITHOUT_MEDIA }), account('bob')]
        rig.clock.now += LINK_MAKERS_MAX_AGE_MS
      })
      expect(seen.cut).toBe(true)
      expect(seen.bytes).toBeLessThan(SIZE)
    })

    it('goes on for everybody else', async () => {
      const seen = await watch('bob', async () => {
        await rig.store.setItemBlocks(MOVIE, ['ann'])
      })
      expect(seen).toEqual({ bytes: SIZE, cut: false })
    })

    it('survives one answer that cannot be read, not a store that stays unreadable', async () => {
      const brief = await watch('ann', async () => {
        rig.clock.now += ACCESS_MAX_AGE_MS
        rig.breakBlockReads(1)
      })
      expect(brief).toEqual({ bytes: SIZE, cut: false })
      const long = await watch('ann', () => {
        rig.clock.now += ACCESS_MAX_AGE_MS
        rig.breakBlockReads(Number.POSITIVE_INFINITY)
      })
      expect(long.cut).toBe(true)
      expect(rig.logger.lines.map((line) => line.message)).toContain(
        'file stream ended early: access-unreadable',
      )
    })
  })

  describe('a playback link', () => {
    it.each([
      ['deleted', []],
      ['disabled', [account('ann', { disabled: true })]],
      ['without the Media right', [account('ann', { scopes: WITHOUT_MEDIA })]],
    ])('stops once the account of its person is %s', async (_n, list) => {
      const video = relative((await linksOf('ann', MOVIE))?.video ?? '')
      expect((await rig.get(video, {})).status).toBe(200)
      rig.accounts.list = list
      rig.clock.now += LINK_MAKERS_MAX_AGE_MS
      expect((await rig.get(video, {})).status).toBe(403)
    })

    it('is not judged when the accounts cannot be read, and reads them once for many requests', async () => {
      const video = relative((await linksOf('ann', MOVIE))?.video ?? '')
      rig.accounts.list = null
      expect((await rig.get(video, {})).status).toBe(503)
      rig.accounts.list = [account('ann')]
      const before = rig.accounts.reads
      for (let i = 0; i < 5; i += 1) expect((await rig.get(video, {})).status).toBe(200)
      expect(rig.accounts.reads - before).toBe(1)
    })

    it('is not judged when the rights cannot be read, and that answer is not kept', async () => {
      const video = relative((await linksOf('ann', MOVIE))?.video ?? '')
      rig.accounts.features = false
      expect((await rig.get(video, {})).status).toBe(503)
      // An administrator holds every right: only the accounts are needed to know it.
      rig.accounts.list = [account('ann', { isAdmin: true })]
      expect((await rig.get(video, {})).status).toBe(200)
      rig.accounts.list = [account('ann')]
      expect((await rig.get(video, {})).status).toBe(503)
      rig.accounts.features = true
      expect((await rig.get(video, {})).status).toBe(200)
    })

    it('plays for a device that names nobody, as the person it was made for', async () => {
      await rig.store.setItemBlocks(MOVIE, ['ann'])
      const links = await linksOf('bob', MOVIE)
      expect((await rig.get(relative(links?.video ?? ''), {})).status).toBe(200)
      expect(
        (await rig.get(relative(Object.values(links?.subtitles ?? {})[0] ?? ''), {})).status,
      ).toBe(200)
    })

    it('cannot be made for a hidden title', async () => {
      await rig.store.setItemBlocks(MOVIE, ['ann'])
      expect(await linksOf('ann', MOVIE)).toBeNull()
    })

    it('stops once its person gets an age limit the title does not pass', async () => {
      const video = relative((await linksOf('ann', MOVIE))?.video ?? '')
      expect((await rig.get(video, {})).status).toBe(200)
      await rig.store.ageLimits.set('ann', { maxAge: 6 })
      expect((await rig.get(video, {})).status).not.toBe(200)
      expect(await linksOf('ann', MOVIE)).toBeNull()
      // The switch that shows what has no rating opens the same link again.
      await rig.store.ageLimits.set('ann', { showUnrated: true })
      expect((await rig.get(video, {})).status).toBe(200)
    })

    it('stops with the next request once the title is hidden from its person, whoever holds it', async () => {
      const links = await linksOf('ann', MOVIE)
      const video = relative(links?.video ?? '')
      expect((await rig.get(video, {})).status).toBe(200)
      await rig.store.setItemBlocks(MOVIE, ['ann'])
      expect((await rig.get(video, {})).status).toBe(404)
      expect(
        (await rig.get(relative(Object.values(links?.subtitles ?? {})[0] ?? ''), {})).status,
      ).toBe(404)
      expect((await rig.get(video, {}, person('bob', '1'))).status).toBe(404)
      expect((await rig.get(video.replace('u=ann', 'u=bob'), {})).status).toBe(403)
    })
  })
})
