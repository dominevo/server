import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ITEMS, type ItemRow } from '../rows.js'
import {
  ADMIN,
  EPISODE,
  FILM,
  openWorld,
  OTHER_FILM,
  RIGHT_FILM,
  RIGHT_SERIES,
  SERIES,
  type World,
  WRONG_FILM,
} from './match-world.js'

describe('correcting a film or a series matched to the wrong title', () => {
  let world: World

  beforeEach(async () => {
    world = await openWorld()
    await world.scan()
    world.secondAsked.length = 0
    await world.store.ageLimits.set('kid', { maxAge: 12, showUnrated: false })
  })
  afterEach(() => world.close())

  const row = async (id: string): Promise<ItemRow | undefined> =>
    (await world.store.queryItems({ where: { id }, limit: 1 }))[0]
  const kidSees = async (id: string): Promise<boolean> =>
    (await world.store.itemRow('kid', id)) !== undefined
  const set = (itemId: string, tmdbId: number | null) =>
    world.service().setMatch({ itemId, tmdbId }, ADMIN)

  it('reads the match an item has, and where it came from', async () => {
    expect(await world.service().getMatch(FILM, 'admin')).toEqual({
      tmdbId: WRONG_FILM,
      title: 'Wrong Harbor',
      year: 2019,
      source: 'library-manager',
      fileName: 'gamma.mkv',
    })
  })

  it('names the file of a film and the folder of a series, never a path', async () => {
    expect((await world.service().getMatch(FILM, 'admin')).fileName).toBe('gamma.mkv')
    expect((await world.service().getMatch(SERIES, 'admin')).fileName).toBe('Alpha')
  })

  it.each([
    ['D:\\films\\Delta (2018)\\delta.mkv', 'delta.mkv'],
    ['/mnt/films/Delta (2018)/', 'Delta (2018)'],
    ['D:\\films\\Delta (2018)\\', 'Delta (2018)'],
    ['/', null],
    ['D:\\', null],
    [null, null],
  ])('gives the base name of the film at %s', async (filePath, fileName) => {
    await world.real.db.upsertMany(
      'media-library:items',
      ['id'],
      [{ ...(await row(FILM)), filePath }],
    )
    expect((await world.service().getMatch(FILM, 'admin')).fileName).toBe(fileName)
  })

  it.each([
    ['D:\\shows\\Alpha\\Season 1\\S01E01.mkv', 'Alpha'],
    ['/mnt/tv/Alpha/Season 01/S01E01.mkv', 'Alpha'],
    ['/S01E01.mkv', null],
    ['D:\\S01E01.mkv', null],
    [null, null],
  ])('gives the folder name of the series of %s', async (filePath, fileName) => {
    await world.real.db.upsertMany(
      'media-library:items',
      ['id'],
      [{ ...(await row(EPISODE)), filePath }],
    )
    expect((await world.service().getMatch(SERIES, 'admin')).fileName).toBe(fileName)
  })

  it('puts the chosen title over the id and the text the arr app holds, for every provider', async () => {
    const answer = await set(FILM, RIGHT_FILM)

    expect(answer).toEqual({
      status: 'applied',
      match: {
        tmdbId: RIGHT_FILM,
        title: 'Quiet Orchard',
        year: 2001,
        source: 'chosen',
        fileName: 'gamma.mkv',
      },
      followedAsOther: false,
    })
    expect(await row(FILM)).toMatchObject({
      id: FILM,
      title: 'Quiet Orchard',
      overview: 'about Quiet Orchard',
      imdbId: 'tt500',
      posterSource: 'https://img.example.com/500.jpg',
      fanartSource: null,
      filePath: '/mnt/movies/Gamma (2019)/gamma.mkv',
    })
    // The second provider knows the wrong film by the id the arr app holds: it is never asked for it.
    expect(world.secondAsked.map((ids) => ids.imdbId)).not.toContain('tt77')
    expect(world.secondAsked.filter((ids) => ids.imdbId?.startsWith('title:'))).toEqual([])
  })

  it('keeps the choice through a rescan and a restart', async () => {
    await set(FILM, RIGHT_FILM)
    world.restart()
    await world.scan()

    expect(await row(FILM)).toMatchObject({ tmdbId: RIGHT_FILM, title: 'Quiet Orchard' })
    expect(await world.service().getMatch(FILM, 'admin')).toMatchObject({ source: 'chosen' })
    expect(world.secondAsked.map((ids) => ids.imdbId)).not.toContain('tt77')
  })

  it('completes a change that was pending when the hub restarted', async () => {
    world.tmdb.down = true
    expect((await set(FILM, RIGHT_FILM)).status).toBe('pending')

    world.restart()
    world.tmdb.down = false
    await world.scan()

    expect(await row(FILM)).toMatchObject({ tmdbId: RIGHT_FILM, title: 'Quiet Orchard' })
    expect(await world.service().getMatch(FILM, 'admin')).toMatchObject({ source: 'chosen' })
  })

  it('drops a choice whose check of the title answers after a later choice was stored', async () => {
    const check = world.tmdb.hold(RIGHT_FILM)
    const slow = set(FILM, RIGHT_FILM)
    await check.asked

    await set(FILM, OTHER_FILM)
    check.release()
    const answer = await slow

    expect(answer.match).toMatchObject({ tmdbId: OTHER_FILM })
    expect(await row(FILM)).toMatchObject({ tmdbId: OTHER_FILM, title: 'Paper Lantern' })
    expect(world.audit.events.at(-1)).toMatchObject({ outcome: 'skipped', reason: 'superseded' })
  })

  it('lets an administrator with an age limit read and undo a choice that is still pending', async () => {
    await world.store.ageLimits.set('admin', { maxAge: 12, showUnrated: false })
    world.tmdb.down = true
    await set(FILM, RIGHT_FILM)

    // Everywhere else the rule of the person holds: its age is not known.
    expect(await world.store.getItem('admin', FILM)).toBeNull()
    expect(await world.service().getMatch(FILM, 'admin')).toMatchObject({ source: 'chosen' })
    expect(await world.service().candidates({ itemId: FILM }, 'admin')).toEqual([])
    await set(FILM, null)
    expect(await row(FILM)).toMatchObject({ tmdbId: WRONG_FILM })
  })

  it('keeps the person rule for an unrated title nobody chose', async () => {
    await world.store.ageLimits.set('admin', { maxAge: 12, showUnrated: false })
    await world.real.db.upsertMany(ITEMS, ['id'], [{ ...(await row(FILM)), details: null }])

    await expect(world.service().getMatch(FILM, 'admin')).rejects.toThrow(/^unknown-item:/)
    await expect(set(FILM, RIGHT_FILM)).rejects.toThrow(/^unknown-item:/)
  })

  it('keeps the person rule once the chosen title is read, and for what was hidden by hand', async () => {
    await world.store.ageLimits.set('admin', { maxAge: 12, showUnrated: false })
    await set(FILM, RIGHT_FILM)
    await expect(world.service().getMatch(FILM, 'admin')).rejects.toThrow(/^unknown-item:/)
    await expect(set(FILM, null)).rejects.toThrow(/^unknown-item:/)

    world.tmdb.down = true
    await set(SERIES, RIGHT_SERIES).catch(() => undefined)
    await world.store.addBlocks([{ userId: 'admin', itemId: SERIES, blockedAt: 1 }])
    await expect(world.service().getMatch(SERIES, 'admin')).rejects.toThrow(/^unknown-item:/)
  })

  it('re-reads a series and its episodes, and leaves progress where it was', async () => {
    await world.store.setProgress('admin', {
      itemId: EPISODE,
      positionMs: 60_000,
      durationMs: 3_600_000,
      updatedAt: 1,
    })
    await set(SERIES, RIGHT_SERIES)

    expect(await row(SERIES)).toMatchObject({ title: 'Right Series', tvdbId: null })
    expect(await row(EPISODE)).toMatchObject({
      title: 'Right Series: opening',
      overview: 'first of Right Series',
      posterSource: 'https://img.example.com/900-e1.jpg',
    })
    expect(await world.store.getProgress('admin', EPISODE)).toMatchObject({ positionMs: 60_000 })
    expect(world.secondAsked.map((ids) => ids.tvdbId)).not.toContain(11)
  })

  it('treats the age as unknown between the choice and the new rating', async () => {
    expect(await kidSees(FILM)).toBe(true)
    // The check that the title exists answers; the read after it is held.
    const service = world.service()
    await service.getMatch(FILM, 'admin')
    const first = world.tmdb.hold(RIGHT_FILM)
    const done = set(FILM, RIGHT_FILM)
    await first.asked
    const second = world.tmdb.hold(RIGHT_FILM)
    first.release()
    await second.asked

    expect(await row(FILM)).toMatchObject({
      tmdbId: RIGHT_FILM,
      title: 'Gamma',
      details: null,
      overview: null,
      posterSource: null,
    })
    expect(await kidSees(FILM)).toBe(false)

    second.release()
    await done
    // Rated R: still not for a person held to 12.
    expect(await kidSees(FILM)).toBe(false)
  })

  it('serves no cached picture of the old title: the picture has a new address', async () => {
    const before = (await world.store.getItem('admin', FILM))?.posterPath
    await set(FILM, RIGHT_FILM)
    const after = (await world.store.getItem('admin', FILM))?.posterPath

    expect(before).toBe(`/addon/media-library/img/${FILM}/poster`)
    expect(after).toMatch(new RegExp(`^/addon/media-library/img/${FILM}/poster\\?v=\\d+$`))
  })

  it('stores the choice as pending when the film database does not answer; the next scan completes it', async () => {
    world.tmdb.down = true
    const answer = await set(FILM, RIGHT_FILM)

    expect(answer.status).toBe('pending')
    expect(answer.match).toMatchObject({ tmdbId: RIGHT_FILM, title: 'Gamma', source: 'chosen' })
    await world.scan()
    expect(await row(FILM)).toMatchObject({ title: 'Gamma', details: null, posterSource: null })

    world.tmdb.down = false
    await world.scan()
    expect(await row(FILM)).toMatchObject({ title: 'Quiet Orchard', tmdbId: RIGHT_FILM })
  })

  it('does not let a scan that started before the choice write the old title back', async () => {
    const held = world.tmdb.hold(WRONG_FILM)
    // Forget the cached answers, so this scan asks for the old title again and is held there.
    await world.real.db.deleteWhere('media-library:matches', { whereNotIn: { key: ['none'] } })
    const scanning = world.scan()
    await held.asked

    await set(FILM, RIGHT_FILM)
    held.release()
    await scanning

    expect(await row(FILM)).toMatchObject({ tmdbId: RIGHT_FILM, title: 'Quiet Orchard' })
  })

  it('keeps the last chosen title when an earlier choice is answered late', async () => {
    const check = world.tmdb.hold(RIGHT_FILM)
    const first = set(FILM, RIGHT_FILM)
    await check.asked
    const read = world.tmdb.hold(RIGHT_FILM)
    check.release()
    await read.asked

    await set(FILM, OTHER_FILM)
    read.release()
    await first

    expect(await row(FILM)).toMatchObject({ tmdbId: OTHER_FILM, title: 'Paper Lantern' })
    expect(await world.service().getMatch(FILM, 'admin')).toMatchObject({ tmdbId: OTHER_FILM })
  })

  it('goes back to the automatic match with null, reading only that item', async () => {
    await set(FILM, RIGHT_FILM)
    const series = await row(SERIES)
    const answer = await set(FILM, null)

    expect(answer.status).toBe('applied')
    expect(answer.match).toEqual({
      tmdbId: WRONG_FILM,
      title: 'Wrong Harbor',
      year: 2019,
      source: 'library-manager',
      fileName: 'gamma.mkv',
    })
    expect(await row(SERIES)).toEqual(series)
  })

  it('leaves the automatic match pending while the source of the item does not answer', async () => {
    await set(FILM, RIGHT_FILM)
    world.arrDown = true
    const answer = await set(FILM, null)

    expect(answer.status).toBe('pending')
    expect(answer.match).toEqual({
      tmdbId: null,
      title: 'Gamma',
      year: 2019,
      source: 'none',
      fileName: 'gamma.mkv',
    })
  })

  it('says the old title was followed, and follows nothing by itself', async () => {
    world.followed.add(WRONG_FILM)
    expect((await set(FILM, RIGHT_FILM)).followedAsOther).toBe(true)
    expect([...world.followed]).toEqual([WRONG_FILM])
  })

  it('writes one audit row per change, with who, the old id and the new one', async () => {
    world.audit.events.length = 0
    await set(FILM, RIGHT_FILM)

    expect(world.audit.events.filter((event) => event.action === 'set-match')).toEqual([
      {
        action: 'set-match',
        actorUserId: 'admin',
        subject: { kind: 'movie', id: FILM, label: 'Wrong Harbor' },
        outcome: 'ok',
        detail: { oldTmdbId: WRONG_FILM, tmdbId: RIGHT_FILM },
      },
    ])
  })

  it('refuses an episode by name, an unknown item and a title the database does not know', async () => {
    await expect(set(EPISODE, RIGHT_SERIES)).rejects.toThrow(/^not-a-film-or-series: .*episode/)
    await expect(set('arr-movies:m:999', RIGHT_FILM)).rejects.toThrow(/^unknown-item:/)
    await expect(set(FILM, 12345)).rejects.toThrow(/^tmdb-not-found:/)
    expect(await row(FILM)).toMatchObject({ tmdbId: WRONG_FILM, title: 'Wrong Harbor' })
    world.sources = { ...world.sources, tmdbToken: '' }
    await expect(set(FILM, RIGHT_FILM)).rejects.toThrow(/^tmdb-not-configured:/)
  })

  it('lists at most 20 candidates for the name of the file and marks the current one', async () => {
    world.search = async () => ({
      results: Array.from({ length: 25 }, (_unused, index) => ({
        id: index === 0 ? WRONG_FILM : 1000 + index,
        title: `Candidate ${index}`,
        release_date: '2001-05-05',
        poster_path: '/p.jpg',
      })),
    })
    const found = await world.service().candidates({ itemId: FILM }, 'admin')

    expect(found).toHaveLength(20)
    expect(found[0]).toEqual({
      tmdbId: WRONG_FILM,
      title: 'Candidate 0',
      year: 2001,
      overview: null,
      posterUrl: 'https://image.tmdb.org/t/p/w185/p.jpg',
      current: true,
    })
    expect(found[1]?.current).toBe(false)
    expect(world.searches.at(-1)).toEqual({
      path: '/search/movie',
      query: { query: 'Gamma', include_adult: 'false' },
    })
    await world.service().candidates({ itemId: SERIES, term: 'orchard', year: 1999 }, 'admin')
    expect(world.searches.at(-1)).toEqual({
      path: '/search/tv',
      query: { query: 'orchard', include_adult: 'false', first_air_date_year: '1999' },
    })
  })

  it('refuses a search that failed instead of answering an empty list', async () => {
    world.search = async () => {
      throw new Error('HTTP 500')
    }
    await expect(world.service().candidates({ itemId: FILM }, 'admin')).rejects.toThrow(
      /^tmdb-unavailable:/,
    )
    world.sources = { ...world.sources, tmdbToken: '' }
    await expect(world.service().candidates({ itemId: FILM }, 'admin')).rejects.toThrow(
      /^tmdb-not-configured:/,
    )
  })

  it('shows nothing of the arr app for an episode the chosen title does not list', async () => {
    world.tmdb.noEpisodes = true
    await set(SERIES, RIGHT_SERIES)
    await world.scan()

    expect(await row(EPISODE)).toMatchObject({
      title: 'Alpha S1E1',
      overview: null,
      posterSource: null,
    })
  })

  it('keeps what was read for the choice when the token is taken away', async () => {
    await set(FILM, RIGHT_FILM)
    world.sources = { ...world.sources, tmdbToken: '' }
    await world.scan()

    expect(await row(FILM)).toMatchObject({ title: 'Quiet Orchard', tmdbId: RIGHT_FILM })
  })
})
