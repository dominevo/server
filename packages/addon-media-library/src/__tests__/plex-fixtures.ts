import type { DbData } from '../db.js'
import type { ItemRow } from '../rows.js'
import type { PlexHttp, PlexHttpRequest } from '../plex-client.js'

export const PLEX_BASE = 'http://plex.example.com:32400'
export const OWNER_TOKEN = 'tok-owner-SECRET'
export const FRIEND_TOKEN = 'tok-friend-SECRET'
export const KID_TOKEN = 'tok-kid-SECRET'

export function itemRow(over: Partial<ItemRow> & Pick<ItemRow, 'id' | 'kind' | 'title'>): ItemRow {
  return {
    parentId: null,
    sortTitle: over.title.toLowerCase(),
    titleFold: over.title.toLowerCase(),
    year: null,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    sourceId: 'folder',
    filePath: null,
    topLevel: over.kind !== 'episode',
    addedAt: 1,
    seenAt: 1,
    ...over,
  }
}

export function asDb(row: ItemRow): DbData {
  return { ...row }
}

/** Our side: one movie, one series with two episodes. */
export const OUR_ITEMS: readonly ItemRow[] = [
  itemRow({
    id: 'm1',
    kind: 'movie',
    title: 'Moon Harbor',
    year: 2019,
    tmdbId: 101,
    filePath: '/mnt/movies/moon.mkv',
  }),
  itemRow({
    id: 'm2',
    kind: 'movie',
    title: 'Quiet Fields',
    year: 2015,
    imdbId: 'tt0000202',
  }),
  itemRow({
    id: 'm3',
    kind: 'movie',
    title: 'Brass Door',
    year: 2011,
    tvdbId: 303,
  }),
  itemRow({
    id: 'm4',
    kind: 'movie',
    title: 'Only By Path',
    year: 2001,
    filePath: '/mnt/movies/path-only.mkv',
  }),
  itemRow({ id: 'm5', kind: 'movie', title: 'Nobody Knows', year: 1999 }),
  itemRow({
    id: 's1',
    kind: 'series',
    title: 'The Alpha Show',
    year: 2020,
    tvdbId: 11,
  }),
  itemRow({ id: 's2', kind: 'series', title: 'Title Only Show', year: 2022 }),
  itemRow({
    id: 'e1',
    kind: 'episode',
    title: 'Pilot',
    parentId: 's1',
    seasonNumber: 1,
    episodeNumber: 1,
    filePath: '/mnt/tv/alpha/s01e01.mkv',
  }),
  itemRow({
    id: 'e2',
    kind: 'episode',
    title: 'Two',
    parentId: 's1',
    seasonNumber: 1,
    episodeNumber: 2,
    filePath: '/mnt/tv/alpha/s01e02.mkv',
  }),
  itemRow({
    id: 'e3',
    kind: 'episode',
    title: 'Opener',
    parentId: 's2',
    seasonNumber: 1,
    episodeNumber: 1,
    filePath: '/mnt/tv/title/s01e01.mkv',
  }),
]

const section = (key: string, type: string) => ({ key, type, title: type })

function meta(row: Record<string, unknown>): Record<string, unknown> {
  return row
}

const MOVIES = [
  meta({
    ratingKey: '1001',
    title: 'Moon Harbor',
    year: 2019,
    duration: 7_200_000,
    viewCount: 1,
    lastViewedAt: 1_700_000_000,
    Guid: [{ id: 'tmdb://101' }, { id: 'imdb://tt0000101' }],
    Media: [{ Part: [{ file: '/data/movies/moon.mkv' }] }],
  }),
  meta({
    ratingKey: '1002',
    title: 'Quiet Fields',
    year: 2015,
    duration: 6_000_000,
    viewOffset: 1_500_000,
    lastViewedAt: 1_700_000_100,
    Guid: [{ id: 'imdb://tt0000202' }, { id: 'tmdb://202' }],
  }),
  meta({
    ratingKey: '1003',
    title: 'Brass Door',
    year: 2011,
    duration: 5_000_000,
    Guid: [{ id: 'tvdb://303' }],
  }),
  meta({
    ratingKey: '1004',
    title: 'Only By Path',
    year: 2001,
    duration: 4_000_000,
    viewCount: 2,
    lastViewedAt: 1_700_000_200,
    Guid: [{ id: 'plex://movie/abc' }],
    Media: [{ Part: [{ file: '/data/movies/path-only.mkv' }] }],
  }),
  meta({
    ratingKey: '1005',
    title: 'Stranger Cut',
    year: 2000,
    duration: 3_000_000,
    viewCount: 1,
    lastViewedAt: 1_700_000_300,
    Guid: [{ id: 'tmdb://999' }],
  }),
]
const SHOWS = [
  meta({
    ratingKey: '2001',
    title: 'The Alpha Show',
    year: 2020,
    Guid: [{ id: 'tvdb://11' }, { id: 'tmdb://5555' }, { id: 'imdb://tt0000011' }],
  }),
  meta({
    ratingKey: '2002',
    title: 'Title Only Show',
    year: 2022,
    Guid: [{ id: 'tvdb://22' }],
  }),
]
const EPISODES = [
  meta({
    ratingKey: '3001',
    title: 'Pilot',
    grandparentRatingKey: '2001',
    grandparentTitle: 'The Alpha Show',
    parentIndex: 1,
    index: 1,
    duration: 1_800_000,
    viewCount: 1,
    lastViewedAt: 1_700_000_400,
  }),
  meta({
    ratingKey: '3002',
    title: 'Two',
    grandparentRatingKey: '2001',
    grandparentTitle: 'The Alpha Show',
    parentIndex: 1,
    index: 2,
    duration: 1_800_000,
    viewOffset: 600_000,
    lastViewedAt: 1_700_000_500,
  }),
  meta({
    ratingKey: '3003',
    title: 'Opener',
    grandparentRatingKey: '2002',
    grandparentTitle: 'Title Only Show',
    parentIndex: 1,
    index: 1,
    duration: 1_800_000,
    viewCount: 1,
    lastViewedAt: 1_700_000_600,
  }),
  meta({
    ratingKey: '3004',
    title: 'Lost',
    grandparentRatingKey: '2003',
    grandparentTitle: 'Ghost Show',
    parentIndex: 4,
    index: 7,
    duration: 1_800_000,
    viewCount: 1,
    lastViewedAt: 1_700_000_700,
  }),
]

/** What a friend (a shared user) sees: only some of the library, with their own state. */
function statesFor(token: string, rows: Record<string, unknown>[]): Record<string, unknown>[] {
  if (token === OWNER_TOKEN) return rows
  if (token === FRIEND_TOKEN) {
    return rows
      .filter((row) => row['ratingKey'] === '1001' || row['ratingKey'] === '3001')
      .map((row) => ({
        ...row,
        viewCount: 1,
        viewOffset: undefined,
        lastViewedAt: 1_800_000_000,
      }))
  }
  return []
}

export interface FakePlex {
  readonly http: PlexHttp
  readonly requests: PlexHttpRequest[]
}

/** A Plex Media Server plus plex.tv with a deterministic answer per path. */
export function fakePlex(opts: { readonly failUsers?: boolean } = {}): FakePlex {
  const requests: PlexHttpRequest[] = []
  const http: PlexHttp = async (request) => {
    requests.push(request)
    const url = new URL(request.url)
    const token = request.headers['X-Plex-Token'] ?? ''
    const json = (body: unknown) => ({
      status: 200,
      body: JSON.stringify(body),
    })
    const xml = (body: string) => ({ status: 200, body })
    if (url.hostname === 'plex.tv') {
      if (opts.failUsers) throw new Error(`connect failed with ${token}`)
      if (url.pathname === '/api/v2/user') {
        return json({
          id: 1,
          username: 'olivia',
          title: 'Olivia',
          email: 'olivia@example.com',
        })
      }
      if (url.pathname === '/api/home/users') {
        return xml(
          '<MediaContainer><User id="1" title="Olivia" username="olivia" email="olivia@example.com" protected="0"/>' +
            '<User id="3" title="Kid" username="" email="" protected="0"/>' +
            '<User id="4" title="Locked" username="" email="" protected="1"/></MediaContainer>',
        )
      }
      if (url.pathname === '/api/servers/MACHINE1/shared_servers') {
        return xml(
          `<MediaContainer><SharedServer id="9" userID="2" username="Frank" email="frank@example.com" accessToken="${FRIEND_TOKEN}"/>` +
            '<SharedServer id="8" userID="5" username="nobody" email="nobody@example.com" accessToken="tok-nobody"/></MediaContainer>',
        )
      }
      if (url.pathname === '/api/home/users/3/switch' && request.method === 'POST') {
        return xml(`<user id="3" title="Kid" authenticationToken="${KID_TOKEN}"/>`)
      }
      return { status: 404, body: '' }
    }
    if (url.pathname === '/identity')
      return json({ MediaContainer: { machineIdentifier: 'MACHINE1' } })
    if (url.pathname === '/library/sections') {
      return json({
        MediaContainer: {
          Directory: [section('1', 'movie'), section('2', 'show'), section('3', 'artist')],
        },
      })
    }
    const type = url.searchParams.get('type')
    const start = Number(url.searchParams.get('X-Plex-Container-Start') ?? '0')
    const size = Number(url.searchParams.get('X-Plex-Container-Size') ?? '100')
    const all =
      url.pathname === '/library/sections/1/all' && type === '1'
        ? MOVIES
        : url.pathname === '/library/sections/2/all' && type === '2'
          ? SHOWS
          : url.pathname === '/library/sections/2/all' && type === '4'
            ? EPISODES
            : null
    if (all === null) return { status: 404, body: '' }
    const rows = statesFor(
      token,
      all.map((row) => ({ ...row })),
    )
    return json({
      MediaContainer: {
        size: rows.slice(start, start + size).length,
        totalSize: rows.length,
        Metadata: rows.slice(start, start + size),
      },
    })
  }
  return { http, requests }
}
