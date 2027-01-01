/**
 * A person who was given Media alone and an age limit, end to end inside the library: the real
 * store, the real catalogue provider, and the real planes behind the hub's proxy. What they may see
 * is the same by catalogue and by address, with a session and with a link made earlier. That every
 * method outside Media is refused to such a person is the hub's half:
 * `server/backend/src/api/trpc/__tests__/only-media-person.spec.ts`.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { createAddonDataPlaneFacility, proxyToUpstream } from '@dominevo/server/system'
import {
  type AddonDataPlaneEndpoint,
  appRootId,
  type CapCaller,
  type FeatureCatalog,
  type GrantItem,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFilePlaneHandler } from '../file-plane.js'
import { FollowService } from '../follow-service.js'
import { createImagePlaneHandler } from '../img-plane.js'
import type { ItemDetails } from '../item-details.js'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore } from '../library-store.js'
import { createLinkMakers, LINK_MAKERS_MAX_AGE_MS } from '../link-makers.js'
import { MEDIA_FEATURE, type MediaAccount } from '../notifications/people.js'
import { createSubtitleService, OnlineSubtitleStore } from '../online-subtitles.js'
import { forPerson, noLongerServed } from '../plane-access.js'
import { createLinkPlaneHandler } from '../playback-link-plane.js'
import { type CatalogueProvider, createMediaLibraryProvider } from '../provider.js'
import { FILES, ITEMS, type ItemRow } from '../rows.js'
import { ScanController } from '../scan-controller.js'
import { StreamingSearch } from '../streaming.js'
import { createSubtitlePlaneHandler } from '../subtitle-plane.js'
import { idleCollections } from './collection-world.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, type RealDb, recordingAudit, recordingLogger } from './helpers.js'
import { asDb, itemRow } from './plex-fixtures.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const SECRET = 'secret'
const KID: CapCaller = { userId: 'kid', isAdmin: false }
const ROOT: CapCaller = { userId: 'root', isAdmin: true }

const ALLOWED = 'lib:m:all'
const LATER_ABOVE = 'lib:m:ten'
const ABOVE = 'lib:m:adult'
const UNRATED = 'lib:m:none'
const HIDDEN = 'lib:m:hidden'
const TITLES: readonly (readonly [string, string | null])[] = [
  [ALLOWED, 'G'],
  [LATER_ABOVE, 'PG'],
  [ABOVE, 'R'],
  [UNRATED, null],
  [HIDDEN, 'G'],
]
const REFUSED = [ABOVE, UNRATED, HIDDEN]

const rated = (certification: string | null): ItemDetails => ({
  genres: { en: ['Drama'] },
  runtimeMinutes: null,
  certification,
  certificationCountry: 'US',
  creators: [],
  directors: [],
  writers: [],
  cast: [],
  guestStars: [],
})

const MEDIA_ENTRY = {
  ...{ app: 'media', addonId: 'media-library', defaultRoles: ['viewer' as const] },
  label: { key: 'media', fallback: 'Media' },
}
const CATALOG: FeatureCatalog = [
  { ...MEDIA_ENTRY, kind: 'app-root', id: appRootId('media') },
  { ...MEDIA_ENTRY, kind: 'feature', id: MEDIA_FEATURE },
]
const ONLY_PICKED: GrantItem = { kind: 'only-granted-features' }
const grant = (featureId: string): GrantItem => ({ kind: 'feature', featureId, effect: 'grant' })
const ONLY_MEDIA: readonly GrantItem[] = [
  ONLY_PICKED,
  grant(appRootId('media')),
  grant(MEDIA_FEATURE),
]
const account = (id: string, items: readonly GrantItem[], isAdmin = false): MediaAccount => ({
  ...{ id, isAdmin, disabled: false },
  scopes: [{ type: 'grants', items: [...items] }],
})

const session = (userId: string): Record<string, string> => ({
  'x-dominevo-user': userId,
  'x-dominevo-user-id': userId,
  'x-dominevo-user-admin': '0',
})
const ids = (rows: readonly { readonly id: string }[]): string[] =>
  rows.map((row) => row.id).toSorted()
const relative = (link: string): string => link.replace('/addon/media-library', '')

describe('a person given Media alone, with an age limit', () => {
  let real: RealDb
  let hub: Server
  let dispose: () => Promise<void>
  let provider: CatalogueProvider
  let accounts: readonly MediaAccount[]
  const clock = { now: 1_700_000_000_000 }
  let get: (
    path: string,
    as: Record<string, string>,
    sent?: Record<string, string>,
  ) => Promise<Response>

  beforeEach(async () => {
    real = await openRealDb()
    const logger = recordingLogger()
    const store = new LibraryStore(
      real.db,
      logger,
      () => 'en',
      () => clock.now,
    )
    await store.init()
    const root = join(realpathSync(real.dir), 'library')
    mkdirSync(root)
    const rows: ItemRow[] = TITLES.map(([id, certification]) =>
      itemRow({
        id,
        kind: 'movie',
        title: `Lantern ${id}`,
        filePath: join(root, `${id.replaceAll(':', '-')}.mkv`),
        posterSource: 'https://img.example/p.jpg',
        details: rated(certification),
      }),
    )
    for (const row of rows) writeFileSync(String(row.filePath), Buffer.alloc(1000, 7))
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      rows.map((row) => asDb({ ...row, translations: null, recentAt: null })),
    )
    await real.db.upsertMany(
      FILES,
      ['path'],
      rows.map((row) => ({
        path: row.filePath,
        sizeBytes: 1000,
        mtimeMs: 1,
        probedAt: 1,
        probeError: null,
        container: 'mkv',
        durationMs: 1_000,
        streams: [],
        chapters: [],
        probeOk: true,
      })),
    )

    const refused = async (): Promise<never> => {
      throw new Error('not used here')
    }
    const follows = new FollowService({
      db: real.db,
      logger,
      now: () => 1,
      tmdb: refused,
      seriesRoots: refused,
      movieRoots: refused,
      tmdbClient: refused,
      libraryRoots: refused,
      rescan: () => false,
    })
    provider = createMediaLibraryProvider(
      store,
      new ScanController(scanRig(real.db, logger).deps, async () => ARR_SOURCES, logger),
      new StreamingSearch({
        config: refused,
        client: () => {
          throw new Error('not used here')
        },
        library: refused,
        defaultLanguage: () => 'en',
        logger,
        now: () => 1,
      }),
      createSubtitleService({
        lookup: (userId, itemId) => store.subtitleLookup(userId, itemId),
        client: {
          search: async () => [],
          download: refused,
          quota: () => null,
          accountState: async () => 'none',
        },
        store: new OnlineSubtitleStore(join(real.dir, 'subtitles')),
        configured: true,
        logger,
        hash: async () => null,
      }),
      follows,
      idleCollections(follows),
      { secret: async () => SECRET, now: () => clock.now },
      async () => [
        { id: 'root', username: 'Root' },
        { id: 'kid', username: 'Kid' },
      ],
      recordingAudit(),
      new LibraryBrowser(store),
    )
    await provider.setAgeLimit({ userId: 'kid', maxAge: 12, caller: ROOT })
    await store.setItemBlocks(HIDDEN, ['kid'])

    accounts = [account('kid', ONLY_MEDIA), account('root', [], true)]
    const mayUseMedia = createLinkMakers(
      {
        accounts: async () => accounts,
        features: async () => ({ catalog: CATALOG, roleOverrides: {} }),
      },
      () => clock.now,
    )
    const roots = async (): Promise<readonly string[]> => [root]
    const access = { ruleFor: (userId: string) => store.ruleFor(userId), mayUseMedia, logger }
    const file = createFilePlaneHandler({
      lookup: async (itemId, userId) => (await store.playableFile(userId, itemId))?.path ?? null,
      becameHidden: noLongerServed({
        mayUseMedia,
        becameHidden: (itemId, userId) => store.becameHidden(userId, itemId),
      }),
      roots,
      logger,
    })
    const subtitle = createSubtitlePlaneHandler({
      sidecars: (itemId, userId) => store.subtitleSidecars(userId, itemId),
      roots,
      logger,
    })
    const endpoints: AddonDataPlaneEndpoint[] = []
    const facility = createAddonDataPlaneFacility({
      addonId: 'media-library',
      logger,
      sink: { set: (_id, eps) => endpoints.splice(0, endpoints.length, ...eps) },
    })
    dispose = () => facility.dispose()
    const serve = facility.dataPlane.serve
    await serve({ prefix: 'file', access: 'viewer', handler: forPerson(access, file) })
    await serve({
      prefix: 'img',
      access: 'viewer',
      handler: forPerson(
        access,
        createImagePlaneHandler({
          source: (itemId, which, userId) => store.imageSource(userId, itemId, which),
          fetchRemote: async () => JPEG,
          roots,
          arrSource: async () => null,
          cacheDir: join(real.dir, 'cache'),
          fetchImage: async () => JPEG,
          grabFrame: async () => JPEG,
          logger,
        }),
      ),
    })
    await serve({
      prefix: 'link',
      access: 'public',
      handler: createLinkPlaneHandler({
        ...access,
        secret: async () => SECRET,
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
    get = (path, as, sent = {}) => {
      sequence += 1
      verified.set(String(sequence), as)
      return fetch(`http://127.0.0.1:${port}${path}`, {
        headers: { ...sent, 'x-test-request': String(sequence) },
      })
    }
  })

  afterEach(async () => {
    hub.closeAllConnections()
    await new Promise<void>((done) => hub.close(() => done()))
    await dispose()
    await real.close()
  })

  const linkOf = async (itemId: string): Promise<string | null> => {
    const links = await provider.getPlaybackLinks({ itemId, caller: KID })
    return links === null ? null : relative(links.video)
  }

  it('the catalogue holds the titles within the limit and no other', async () => {
    expect(ids((await provider.listMovies({ caller: KID })).items)).toEqual([ALLOWED, LATER_ABOVE])
    expect(ids((await provider.browse({ section: 'titles', caller: KID })).items)).toEqual([
      ALLOWED,
      LATER_ABOVE,
    ])
    expect(ids(await provider.search({ query: 'lantern', caller: KID }))).toEqual([
      ALLOWED,
      LATER_ABOVE,
    ])
    for (const itemId of REFUSED) {
      expect(await provider.getItem({ itemId, caller: KID }), itemId).toBeNull()
      expect(await provider.getItemDetails({ itemId, caller: KID }), itemId).toBeNull()
      expect(await provider.getPlaybackLinks({ itemId, caller: KID }), itemId).toBeNull()
    }
    expect(ids((await provider.listMovies({ caller: ROOT })).items)).toHaveLength(TITLES.length)
  })

  it('an allowed title plays by its address, whole and by range, and shows its image', async () => {
    const whole = await get(`/file/${ALLOWED}`, session('kid'))
    expect([whole.status, (await whole.arrayBuffer()).byteLength]).toEqual([200, 1000])
    const part = await get(`/file/${ALLOWED}`, session('kid'), { Range: 'bytes=100-199' })
    expect([part.status, part.headers.get('content-range')]).toEqual([206, 'bytes 100-199/1000'])
    expect((await get(`/img/${ALLOWED}/poster`, session('kid'))).status).toBe(200)
    const link = await linkOf(ALLOWED)
    // A TV or an external player sends no session at all.
    expect((await get(link ?? '', {}, { Range: 'bytes=0-9' })).status).toBe(206)
  })

  it.each(
    REFUSED,
  )('%s does not play by its address, and does not show its image', async (itemId) => {
    expect((await get(`/file/${itemId}`, session('kid'))).status).toBe(404)
    expect((await get(`/file/${itemId}`, session('kid'), { Range: 'bytes=0-9' })).status).toBe(404)
    expect((await get(`/img/${itemId}/poster`, session('kid'))).status).toBe(404)
    expect((await get(`/file/${itemId}`, session('root'))).status).toBe(200)
  })

  it('an address they got while a title was within the limit stops with the limit', async () => {
    const link = await linkOf(LATER_ABOVE)
    expect((await get(link ?? '', {})).status).toBe(200)
    expect((await get(`/file/${LATER_ABOVE}`, session('kid'))).status).toBe(200)
    await provider.setAgeLimit({ userId: 'kid', maxAge: 6, caller: ROOT })
    expect((await get(link ?? '', {})).status).toBe(404)
    expect((await get(`/file/${LATER_ABOVE}`, session('kid'))).status).toBe(404)
    expect((await get(`/img/${LATER_ABOVE}/poster`, session('kid'))).status).toBe(404)
    expect(await linkOf(LATER_ABOVE)).toBeNull()
    expect((await get(`/file/${ALLOWED}`, session('kid'))).status).toBe(200)
  })

  it('an address of theirs stops for every title once Media is not among their apps', async () => {
    const link = await linkOf(ALLOWED)
    expect((await get(link ?? '', {})).status).toBe(200)
    accounts = [account('kid', [ONLY_PICKED]), account('root', [], true)]
    clock.now += LINK_MAKERS_MAX_AGE_MS
    expect((await get(link ?? '', {})).status).toBe(403)
    expect((await get(`/file/${ALLOWED}`, session('kid'))).status).toBe(404)
    expect((await get(`/img/${ALLOWED}/poster`, session('kid'))).status).toBe(404)
  })
})
