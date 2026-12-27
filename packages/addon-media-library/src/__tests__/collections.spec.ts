import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CONFIRM_AFTER_MS } from '../collection-changes.js'
import { COLLECTION_PARTS, FOLLOWED, FOLLOWED_COLLECTIONS, STOPPED_MOVIES } from '../rows.js'
import {
  ADMIN,
  type CollectionWorld,
  collectionWorld,
  DAY_MS,
  day,
  HOUR_MS,
  VIEWER,
} from './collection-world.js'

const SET = 900

describe('film collections', () => {
  let world: CollectionWorld

  /** Seven movies: 1 watched, 2 in the library, 3 and 4 out, 5 with a day to come, 6 in cinemas, 7 announced. */
  beforeEach(async () => {
    world = await collectionWorld()
    const { state } = world
    state.collections.set(SET, [
      { id: 7 },
      { id: 5, date: day(40) },
      { id: 1, date: '2014-01-01' },
      { id: 2, date: '2016-01-01' },
      { id: 3, date: '2020-01-01' },
      { id: 4, date: '2022-01-01' },
      { id: 6, date: day(-3) },
    ])
    state.movies.set(1, { home: '2014-05-01', collection: SET })
    state.movies.set(2, { home: '2016-05-01', collection: SET })
    state.movies.set(3, { home: '2020-05-01', collection: SET })
    state.movies.set(4, { home: '2022-05-01', collection: SET })
    state.movies.set(5, { cinema: day(40), home: day(90), collection: SET })
    state.movies.set(6, { cinema: day(-3), collection: SET })
    state.movies.set(7, { collection: SET })
    await world.watch('root', await world.file(1))
    await world.file(2)
  })
  afterEach(() => world.close())

  const statesOf = async (service = world.service, caller = ADMIN) =>
    (await service.get(SET, caller)).parts.map(({ tmdbId, state }) => `${tmdbId}:${state}`)

  describe('reading one', () => {
    it('says where each movie stands, by date with the undated last, and counts them', async () => {
      const read = await world.service.get(SET, ADMIN)
      expect(read.parts.map(({ tmdbId, state }) => `${tmdbId}:${state}`)).toEqual([
        '1:watched',
        '2:in-library',
        '3:missing',
        '4:missing',
        '6:upcoming',
        '5:upcoming',
        '7:undated',
      ])
      expect(read.counts).toEqual({
        total: 7,
        inLibrary: 2,
        missing: 2,
        upcoming: 2,
        undated: 1,
        notFollowed: 0,
        unread: 0,
      })
      expect(read).toMatchObject({ name: `Set ${SET}`, followed: false, unanswered: false })
      expect(read.parts.find(({ tmdbId }) => tmdbId === 5)).toMatchObject({
        year: 2026,
        releaseDate: day(90),
        cinemaDate: day(40),
        onlinePosterUrl: 'https://image.tmdb.org/t/p/w500/p5.jpg',
      })
    })

    it('watched is that person, not the household', async () => {
      expect((await statesOf(world.service, VIEWER))[0]).toBe('1:in-library')
    })

    it('leaves out adult titles and bonus material', async () => {
      world.state.collections.set(SET, [{ id: 3 }, { id: 8, adult: true }, { id: 9, video: true }])
      expect(await statesOf()).toEqual(['3:missing'])
    })

    it('is asked of TMDB once for a while, and what was read is kept when TMDB stops answering', async () => {
      await world.service.get(SET, ADMIN)
      const asked = world.calls.length
      await world.service.get(SET, ADMIN)
      expect(world.calls).toHaveLength(asked)
      world.state.now += DAY_MS
      world.state.isDown = true
      const old = await world.service.get(SET, ADMIN)
      expect(old).toMatchObject({ unanswered: true, checkedAt: world.state.now - DAY_MS })
      expect(old.counts.total).toBe(7)
    })

    it('a movie whose dates cannot be read is said so, never "missing" or "no date"', async () => {
      world.state.movies.delete(3)
      expect(await statesOf()).toContain('3:unread')
    })

    it('refuses one that is not there, one that cannot be read, and any without a token, each by its name', async () => {
      await expect(world.service.get(1, ADMIN)).rejects.toThrow(/^collection-not-found/)
      world.state.isDown = true
      await expect(world.service.get(SET, ADMIN)).rejects.toThrow(/^tmdb-unavailable/)
      world.state.hasToken = false
      await expect(world.service.get(SET, ADMIN)).rejects.toThrow(/^tmdb-not-configured/)
    })
  })

  describe('of a movie of the library', () => {
    it('is the one TMDB names, and none is told from not known', async () => {
      expect(await world.service.ofMovie(2, ADMIN)).toMatchObject({
        kind: 'read',
        collection: { collectionId: SET },
      })
      world.state.movies.set(20, {})
      expect(await world.service.ofMovie(20, ADMIN)).toEqual({ kind: 'none' })
      expect(await world.service.ofMovie(null, ADMIN)).toEqual({ kind: 'none' })
      world.state.isDown = true
      expect(await world.service.ofMovie(21, ADMIN)).toEqual({ kind: 'unknown' })
    })

    it('that has one whose list was never read is named, without a number', async () => {
      await world.service.ofMovie(2, ADMIN)
      world.state.isDown = true
      expect(await world.restarted().ofMovie(2, ADMIN)).toEqual({
        kind: 'unread',
        collectionId: SET,
        name: `Set ${SET}`,
      })
    })
  })

  describe('following one', () => {
    it('follows every movie without a file at once, says what it added, and adds nothing the second time', async () => {
      const first = await world.service.follow(SET, ADMIN)
      expect(first.added).toEqual({ total: 5, missing: 2, upcoming: 2, undated: 1, unread: 0 })
      expect(first.collection.followed).toBe(true)
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7])
      await world.follows.unfollow('tmdb-movie:4')
      const second = await world.service.follow(SET, ADMIN)
      expect(second.added.total).toBe(0)
      expect(await world.followed()).toEqual([3, 5, 6, 7])
    })

    it('two people at the same moment make one follow, and one stop ends it for both', async () => {
      const [one, two] = await Promise.all([
        world.service.follow(SET, ADMIN),
        world.service.follow(SET, { userId: 'other', isAdmin: true }),
      ])
      expect([one.added.total, two.added.total].toSorted()).toEqual([0, 5])
      expect(await world.service.unfollow(SET)).toEqual({ removed: true })
      expect(await world.followed()).toEqual([])
      expect(await world.service.unfollow(SET)).toEqual({ removed: false })
    })

    it('the movies are in the calendar and the wanted list at once, by the dates that were read', async () => {
      await world.service.follow(SET, ADMIN)
      expect((await world.follows.wanted({})).map(({ tmdbId }) => tmdbId)).toEqual([3, 4])
      const coming = await world.follows.calendar({ days: 100 })
      expect(coming.map((entry) => entry.followId)).toEqual(['tmdb-movie:5', 'tmdb-movie:5'])
    })

    it('dozens of movies cost one question each, none for a name', async () => {
      const ids = Array.from({ length: 40 }, (_, index) => 100 + index)
      world.state.collections.set(
        SET,
        ids.map((id) => ({ id })),
      )
      for (const id of ids) world.state.movies.set(id, { home: '2020-01-01' })
      await world.service.follow(SET, ADMIN)
      await world.follows.settled()
      expect(await world.followed()).toHaveLength(40)
      expect(world.calls.length).toBeLessThanOrEqual(41)
    })

    it('a movie whose dates could not be read is followed all the same, and asked for again', async () => {
      world.state.movies.delete(3)
      expect((await world.service.follow(SET, ADMIN)).added).toMatchObject({ total: 5, unread: 1 })
      expect(await world.followed()).toContain(3)
    })

    it('nothing is followed when TMDB does not answer', async () => {
      world.state.isDown = true
      await expect(world.service.follow(SET, ADMIN)).rejects.toThrow(/^tmdb-unavailable/)
      expect(await world.followed()).toEqual([])
    })
  })

  describe('stopping', () => {
    it('one movie: it is "not followed", leaves the missing count and is not followed again', async () => {
      await world.service.follow(SET, ADMIN)
      await world.follows.unfollow('tmdb-movie:4')
      const { counts, parts } = await world.service.get(SET, ADMIN)
      expect(parts.find(({ tmdbId }) => tmdbId === 4)?.state).toBe('not-followed')
      expect(counts).toMatchObject({ missing: 1, notFollowed: 1 })
      expect((await world.service.get(SET, ADMIN)).followedByIt).toBe(4)
      world.state.now += DAY_MS
      await world.sweep()
      expect(await world.followed()).toEqual([3, 5, 6, 7])
    })

    it('the collection: only the follows it made go', async () => {
      await world.follows.followMovie({ tmdbId: 3 })
      await world.service.follow(SET, ADMIN)
      await world.follows.unfollow('tmdb-movie:4')
      await world.follows.followMovie({ tmdbId: 4 })
      expect(await world.service.get(SET, ADMIN)).toMatchObject({ followedByIt: 3 })
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([3, 4])
      expect(await world.service.list(ADMIN)).toEqual([])
    })

    it('a movie it had followed and somebody then followed by itself stays', async () => {
      await world.service.follow(SET, ADMIN)
      await world.follows.followMovie({ tmdbId: 3 })
      expect((await world.service.get(SET, ADMIN)).followedByIt).toBe(4)
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([3])
    })

    it('a movie that another followed collection has too stays', async () => {
      world.state.collections.set(SET + 1, [{ id: 3 }, { id: 5 }])
      await world.service.follow(SET, ADMIN)
      await world.service.follow(SET + 1, ADMIN)
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([3, 5])
    })

    it('a movie that had a file is not followed when the file goes', async () => {
      await world.service.follow(SET, ADMIN)
      await world.file(2, null, null)
      world.state.now += DAY_MS
      await world.sweep()
      expect(await world.followed()).not.toContain(2)
      expect(await statesOf()).toContain('2:not-followed')
    })
  })

  describe('a movie that two followed collections have', () => {
    const OTHER = SET + 1
    beforeEach(() => {
      world.state.collections.set(OTHER, [{ id: 3 }, { id: 5 }])
    })
    const bothOf = async (): Promise<void> => {
      await world.service.follow(SET, ADMIN)
      expect((await world.service.follow(OTHER, ADMIN)).added.total).toBe(0)
    }

    it.each([
      ['the first one first', [SET, OTHER]],
      ['the second one first', [OTHER, SET]],
    ])('goes with the last of them, %s', async (_, [first = 0, last = 0]) => {
      await bothOf()
      await world.service.unfollow(first)
      expect(await world.followed()).toEqual(expect.arrayContaining([3, 5]))
      expect((await world.service.get(last, ADMIN)).followedByIt).toBe(last === SET ? 5 : 2)
      await world.service.unfollow(last)
      expect(await world.followed()).toEqual([])
    })

    it.each([
      ['the first one first', [SET, OTHER]],
      ['the second one first', [OTHER, SET]],
    ])('stays when it left one of them, %s', async (_, order) => {
      await bothOf()
      const listed = world.state.collections.get(SET) ?? []
      world.state.collections.set(
        SET,
        listed.filter(({ id }) => id !== 5),
      )
      for (const wait of [DAY_MS, HOUR_MS]) {
        world.state.now += wait
        await world.sweep()
      }
      for (const collectionId of order) await world.service.unfollow(collectionId)
      expect(await world.followed()).toEqual([5])
    })

    it.each([
      ['the first one first', [SET, OTHER]],
      ['the second one first', [OTHER, SET]],
    ])('goes too when one saw it with a file, which is gone, %s', async (_, order) => {
      await world.file(3)
      await world.service.follow(SET, ADMIN)
      await world.file(3, null, null)
      await world.service.follow(OTHER, ADMIN)
      expect(await world.followed()).toContain(3)
      for (const collectionId of order) await world.service.unfollow(collectionId)
      expect(await world.followed()).toEqual([])
    })
  })

  describe('a movie the household stopped', () => {
    const OTHER = SET + 1
    beforeEach(() => {
      world.state.collections.set(OTHER, [{ id: 4 }, { id: 5 }])
    })
    const otherOf = async () => {
      const { parts, counts } = await world.service.get(OTHER, ADMIN)
      return { state: parts.find(({ tmdbId }) => tmdbId === 4)?.state, counts }
    }

    it.each([
      ['while the first one is followed', false],
      ['after the first one was stopped too', true],
    ])('stays stopped in another collection that is followed later, %s', async (_, isStopped) => {
      await world.service.follow(SET, ADMIN)
      await world.follows.unfollow('tmdb-movie:4')
      if (isStopped) await world.service.unfollow(SET)
      await world.service.follow(OTHER, ADMIN)
      expect(await world.followed()).not.toContain(4)
      expect(await otherOf()).toMatchObject({
        state: 'not-followed',
        counts: { notFollowed: 1, missing: 0 },
      })
      world.state.now += DAY_MS
      await world.sweep()
      expect(await world.followed()).not.toContain(4)
    })

    it('stays stopped when it joins another collection', async () => {
      world.state.collections.set(OTHER, [{ id: 5 }])
      await world.service.follow(SET, ADMIN)
      await world.service.follow(OTHER, ADMIN)
      await world.follows.unfollow('tmdb-movie:4')
      world.state.collections.set(OTHER, [{ id: 4 }, { id: 5 }])
      world.state.now += DAY_MS
      await world.sweep()
      expect(await world.followed()).toEqual([3, 5, 6, 7])
      expect((await otherOf()).state).toBe('not-followed')
    })

    it('while no followed collection had it is followed with the next collection', async () => {
      await world.follows.followMovie({ tmdbId: 4 })
      await world.follows.unfollow('tmdb-movie:4')
      expect((await world.service.follow(SET, ADMIN)).added.total).toBe(5)
      expect(await world.followed()).toContain(4)
    })

    it('after it left the only followed collection is followed with the next one', async () => {
      await world.service.follow(SET, ADMIN)
      const listed = world.state.collections.get(SET) ?? []
      world.state.collections.set(
        SET,
        listed.filter(({ id }) => id !== 4),
      )
      for (const wait of [DAY_MS, HOUR_MS]) {
        world.state.now += wait
        await world.sweep()
      }
      await world.follows.unfollow('tmdb-movie:4')
      await world.service.follow(OTHER, ADMIN)
      expect(await world.followed()).toContain(4)
    })

    it('is not stopped while the collections cannot be read, and that is said', async () => {
      await world.service.follow(SET, ADMIN)
      world.state.unreadable = COLLECTION_PARTS
      await expect(world.follows.unfollow('tmdb-movie:4')).rejects.toThrow('does not answer')
      world.state.unreadable = null
      expect(await world.followed()).toContain(4)
      expect(world.logger.lines).toContainEqual(
        expect.objectContaining({ level: 'warn', message: expect.stringMatching(/not stopped/) }),
      )
    })

    it('is back when somebody follows it, as their own, and is stopped no more', async () => {
      await world.service.follow(SET, ADMIN)
      await world.follows.unfollow('tmdb-movie:4')
      await world.service.follow(OTHER, ADMIN)
      await world.follows.followMovie({ tmdbId: 4 })
      expect((await otherOf()).state).toBe('missing')
      for (const collectionId of [SET, OTHER]) await world.service.unfollow(collectionId)
      expect(await world.followed()).toEqual([4])
      expect(await world.db.count(STOPPED_MOVIES)).toBe(0)
    })

    it('is not what stopping a collection does to its movies: followed again it follows them', async () => {
      await world.service.follow(SET, ADMIN)
      await world.service.unfollow(SET)
      expect((await world.service.follow(SET, ADMIN)).added.total).toBe(5)
    })
  })

  describe('a write the store refuses leaves nothing of the whole', () => {
    const WRITTEN = [FOLLOWED, COLLECTION_PARTS, FOLLOWED_COLLECTIONS]

    it.each(WRITTEN)('of a follow: %s', async (collection) => {
      world.state.refuses = collection
      await expect(world.service.follow(SET, ADMIN)).rejects.toThrow()
      expect(await world.followed()).toEqual([])
      world.state.refuses = null
      expect((await world.service.follow(SET, ADMIN)).added.total).toBe(5)
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([])
    })

    it.each(WRITTEN)('of a movie that joins: %s', async (collection) => {
      await world.service.follow(SET, ADMIN)
      const listed = world.state.collections.get(SET) ?? []
      world.state.collections.set(SET, [...listed, { id: 8 }])
      world.state.movies.set(8, {})
      world.state.refuses = collection
      await expect(world.service.refresh(SET, ADMIN)).rejects.toThrow()
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7])
      world.state.refuses = null
      await world.service.refresh(SET, ADMIN)
      expect(await world.followed()).toContain(8)
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([])
    })

    it.each(WRITTEN)('of a stop: %s', async (collection) => {
      await world.service.follow(SET, ADMIN)
      world.state.refuses = collection
      await expect(world.service.unfollow(SET)).rejects.toThrow()
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7])
      expect(await world.service.get(SET, ADMIN)).toMatchObject({ followed: true, followedByIt: 5 })
    })

    it('of one movie: what cannot be remembered as stopped is not stopped', async () => {
      await world.service.follow(SET, ADMIN)
      world.state.refuses = STOPPED_MOVIES
      await expect(world.follows.unfollow('tmdb-movie:4')).rejects.toThrow()
      expect(await world.followed()).toContain(4)
    })
  })

  describe('a movie TMDB does not have', () => {
    const asked = (): number => world.calls.filter(({ url }) => url.includes('/movie/3')).length

    it('is asked for once a day, not at every look, and is "not known" all along', async () => {
      world.state.movies.delete(3)
      for (let look = 0; look < 3; look += 1) {
        expect(await statesOf()).toContain('3:unread')
        expect(await world.service.ofMovie(3, ADMIN)).toEqual({ kind: 'unknown' })
      }
      expect(asked()).toBe(1)
      world.state.now += DAY_MS
      world.state.movies.set(3, { home: '2020-05-01' })
      expect(await statesOf()).toContain('3:missing')
      expect(asked()).toBe(2)
    })

    it('no answer is not "does not have": it is asked again at the next look', async () => {
      world.state.isDown = true
      await world.service.ofMovie(3, ADMIN)
      world.state.isDown = false
      expect(await world.service.ofMovie(3, ADMIN)).toMatchObject({ kind: 'read' })
    })
  })

  describe('the daily read', () => {
    beforeEach(async () => {
      await world.service.follow(SET, ADMIN)
    })
    const later = async (ms: number): Promise<void> => {
      world.state.now += ms
      await world.sweep()
    }
    const without = (...ids: readonly number[]) =>
      (world.state.collections.get(SET) ?? []).filter(({ id }) => !ids.includes(id))

    it('is made once a day, when nobody is watching', async () => {
      const lists = (): number =>
        world.calls.filter(({ url }) => url.includes('/collection/')).length
      const before = lists()
      await later(DAY_MS - HOUR_MS)
      expect(lists()).toBe(before)
      world.state.isBusy = true
      await later(HOUR_MS)
      expect(lists()).toBe(before)
      world.state.isBusy = false
    })

    it('a movie that joins is followed at once, one that is in the library already is not', async () => {
      world.state.collections.set(SET, [...without(), { id: 8 }, { id: 9, date: '2019-01-01' }])
      world.state.movies.set(8, { cinema: day(200) })
      await world.file(9)
      await later(DAY_MS)
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7, 8])
      expect(await world.service.joined()).toEqual([
        {
          collectionId: SET,
          name: `Set ${SET}`,
          movies: [
            expect.objectContaining({
              name: 'Sample 8',
              addedAt: world.state.now,
              isRead: true,
              cinemaDate: day(200),
            }),
          ],
        },
      ])
    })

    it('those that were there when it was followed did not join', async () => {
      await later(DAY_MS)
      expect(await world.service.joined()).toEqual([])
    })

    it.each([
      ['an error', () => (world.state.isDown = true)],
      ['an empty list', () => world.state.collections.set(SET, [])],
      ['a missing token', () => (world.state.hasToken = false)],
    ])('%s changes nothing, however often, and is said once', async (_, breaks) => {
      breaks()
      for (let i = 0; i < 4; i += 1) await later(DAY_MS)
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7])
      expect(await world.service.get(SET, ADMIN)).toMatchObject({
        followed: true,
        unanswered: true,
        gone: false,
        counts: { total: 7 },
        departed: [],
      })
      const said = world.logger.lines.filter(({ message }) =>
        message.startsWith('collection refresh failed'),
      )
      expect(said).toHaveLength(1)
    })

    it('is tried again within the hour after no answer', async () => {
      world.state.isDown = true
      await later(DAY_MS)
      world.state.isDown = false
      await later(HOUR_MS)
      expect(await world.service.get(SET, ADMIN)).toMatchObject({
        unanswered: false,
        checkedAt: world.state.now,
      })
    })

    it('a movie that is not listed any more has left only after two equal answers, and stays followed', async () => {
      world.state.collections.set(SET, without(5))
      await later(DAY_MS)
      expect(await statesOf()).toHaveLength(7)
      // Asked again right away it is the same answer, not a second one.
      await later(CONFIRM_AFTER_MS / 2)
      expect(await statesOf()).toHaveLength(7)
      await later(HOUR_MS)
      const { departed, counts } = await world.service.get(SET, ADMIN)
      expect(departed).toEqual([{ tmdbId: 5, title: 'Sample 5' }])
      expect(counts.total).toBe(6)
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([5])
    })

    it('one that is back in the next answer never left, and two different answers confirm nothing', async () => {
      const all = without()
      world.state.collections.set(SET, without(5))
      await later(DAY_MS)
      world.state.collections.set(
        SET,
        all.filter(({ id }) => id !== 6),
      )
      await later(HOUR_MS)
      expect((await world.service.get(SET, ADMIN)).departed).toEqual([])
      world.state.collections.set(SET, all)
      await later(HOUR_MS)
      await later(DAY_MS)
      expect(await world.service.get(SET, ADMIN)).toMatchObject({
        departed: [],
        counts: { total: 7 },
      })
    })

    it('a collection TMDB dropped is said so after two answers, its movies followed one by one', async () => {
      world.state.collections.delete(SET)
      await later(DAY_MS)
      expect((await world.service.get(SET, ADMIN)).gone).toBe(false)
      await later(HOUR_MS)
      expect(await world.service.get(SET, ADMIN)).toMatchObject({
        gone: true,
        counts: { total: 7 },
      })
      await world.service.unfollow(SET)
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7])
    })

    it('can be asked for now', async () => {
      world.state.collections.set(SET, [...without(), { id: 8 }])
      world.state.movies.set(8, {})
      expect((await world.service.refresh(SET, ADMIN)).counts.undated).toBe(2)
      await expect(world.service.refresh(1, ADMIN)).rejects.toThrow(/^collection-not-found/)
    })
  })

  describe('who sees what', () => {
    beforeEach(async () => {
      for (const [id, movie] of world.state.movies)
        world.state.movies.set(id, { ...movie, rating: id === 4 || id === 7 ? 'R' : 'G' })
      await world.file(1, 'G')
      await world.file(2, 'R')
      await world.store.ageLimits.set('root', { maxAge: 12, showUnrated: true })
    })

    it('a movie over the limit is in no list and no count, with a file or without', async () => {
      const { parts, counts } = await world.service.get(SET, ADMIN)
      expect(parts.map(({ tmdbId }) => tmdbId)).toEqual([1, 3, 6, 5])
      expect(counts).toMatchObject({ total: 4, inLibrary: 1, missing: 1, undated: 0 })
    })

    it('one whose rating could not be read is not told either, not even as a number', async () => {
      world.state.movies.delete(3)
      const { parts, counts } = await world.service.get(SET, ADMIN)
      expect(parts.map(({ tmdbId }) => tmdbId)).toEqual([1, 6, 5])
      expect(counts).toMatchObject({ total: 3, unread: 0 })
    })

    it('what was added is counted without them, and the calendar and the lists agree', async () => {
      const { added } = await world.service.follow(SET, ADMIN)
      expect(added).toMatchObject({ total: 3, missing: 1, undated: 0 })
      const sees = await world.store.titleRuleFor('root')
      expect((await world.follows.listFollowed(sees)).map(({ tmdbId }) => tmdbId)).toEqual([
        3, 5, 6,
      ])
      expect((await world.follows.wanted({}, sees)).map(({ tmdbId }) => tmdbId)).toEqual([3])
      expect(await world.followed()).toEqual([3, 4, 5, 6, 7])
    })

    it('a collection with nothing they may see is refused as unknown, and listed nowhere', async () => {
      world.state.collections.set(SET, [{ id: 4 }, { id: 7 }])
      await world.service.follow(SET, VIEWER)
      expect(await world.service.list(ADMIN)).toEqual([])
      await expect(world.service.get(SET, ADMIN)).rejects.toThrow(/^collection-not-found/)
      expect(await world.service.ofMovie(4, ADMIN)).toEqual({ kind: 'none' })
    })

    it('a search answers them nothing, and asks nothing', async () => {
      world.state.found = [SET]
      expect(await world.service.search('set', ADMIN)).toEqual([])
      expect(world.calls).toEqual([])
    })

    it('who is not an administrator is not told what the household follows', async () => {
      await world.service.follow(SET, { userId: 'other', isAdmin: true })
      await world.follows.unfollow('tmdb-movie:4')
      const read = await world.service.get(SET, VIEWER)
      expect(read).toMatchObject({ followed: false, departed: [], counts: { notFollowed: 0 } })
      expect(read.parts.every(({ followId }) => followId === null)).toBe(true)
      expect(read.parts.find(({ tmdbId }) => tmdbId === 4)?.state).toBe('missing')
    })
  })

  describe('finding and listing', () => {
    it('a hit says how many movies it has and whether it is followed, and one not read says no number', async () => {
      world.state.found = [SET, 901]
      await world.service.follow(SET, ADMIN)
      expect(await world.service.search('set', ADMIN)).toEqual([
        {
          collectionId: SET,
          name: `Set ${SET}`,
          onlinePosterUrl: null,
          counts: { total: 7, inLibrary: 2 },
          followed: true,
        },
        {
          collectionId: 901,
          name: 'Set 901',
          onlinePosterUrl: null,
          counts: null,
          followed: false,
        },
      ])
    })

    it('the followed ones are listed as they are held, with TMDB away', async () => {
      await world.service.follow(SET, ADMIN)
      world.state.isDown = true
      const asked = world.calls.length
      expect(await world.restarted().list(ADMIN)).toMatchObject([
        { collectionId: SET, followed: true, counts: { missing: 2 } },
      ])
      expect(world.calls).toHaveLength(asked)
    })
  })
})
