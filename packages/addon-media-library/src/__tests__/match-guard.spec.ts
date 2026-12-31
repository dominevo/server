import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHOSEN_MATCHES, ChosenMatchRowSchema, ITEMS, type ItemRow } from '../rows.js'
import {
  ADMIN,
  FILM,
  HARBOR,
  openWorld,
  OTHER_FILM,
  OTHER_ROW,
  RIGHT_FILM,
  type World,
} from './match-world.js'

const DAY = 24 * 60 * 60 * 1000
/** Number 7 after the manager was rebuilt: another film. */
const LANTERN = { id: 7, title: 'Paper Lantern', year: 2001, tmdbId: OTHER_FILM }
const NAMELESS = { id: 7, title: 'Gamma Nights', year: 2019 }

describe('a choice stays with the title it was made about', () => {
  let world: World

  beforeEach(async () => {
    world = await openWorld()
    world.films = [HARBOR, OTHER_ROW]
    await world.scan()
  })
  afterEach(() => world.close())

  const row = async (id: string): Promise<ItemRow | undefined> =>
    (await world.store.queryItems({ where: { id }, limit: 1 }))[0]
  const set = (tmdbId: number) => world.service().setMatch({ itemId: FILM, tmdbId }, ADMIN)
  const choices = async () =>
    (await world.real.db.query(CHOSEN_MATCHES)).map((entry) => ChosenMatchRowSchema.parse(entry))
  const dropLines = () =>
    world.logger.lines.filter((line) => line.message.startsWith('chosen title dropped'))

  it('is dropped, once, when the number comes back for another film', async () => {
    await set(RIGHT_FILM)
    world.films = [LANTERN, OTHER_ROW]
    await world.scan()

    expect(await choices()).toEqual([])
    expect(await row(FILM)).toMatchObject({
      title: 'Paper Lantern',
      tmdbId: OTHER_FILM,
      matchSource: 'library-manager',
      details: { certification: 'PG' },
    })
    await world.scan()
    expect(dropLines()).toHaveLength(1)
  })

  it('writes nothing of the old choice when the new film cannot be read', async () => {
    await set(RIGHT_FILM)
    world.films = [LANTERN, OTHER_ROW]
    world.tmdb.down = true
    world.sources = { ...world.sources, metadataSteps: ['local', 'arr', 'tmdb'] }
    await world.real.db.deleteWhere('media-library:matches', { whereNotIn: { key: ['none'] } })
    await world.scan()

    expect(await row(FILM)).toMatchObject({ details: null, tmdbId: OTHER_FILM })
  })

  it('is decided by title and year when the manager gives no id', async () => {
    world.films = [NAMELESS, OTHER_ROW]
    await world.scan()
    await set(RIGHT_FILM)
    await world.scan()
    expect(await choices()).toHaveLength(1)

    world.films = [{ ...NAMELESS, year: 1985 }, OTHER_ROW]
    await world.scan()
    expect(await choices()).toEqual([])
  })

  it('is kept when the manager renames the film it still calls by the same id', async () => {
    await set(RIGHT_FILM)
    world.films = [{ ...HARBOR, title: 'Harbor, the wrong one' }, OTHER_ROW]
    await world.scan()

    expect(await row(FILM)).toMatchObject({ tmdbId: RIGHT_FILM, title: 'Quiet Orchard' })
  })

  it('asks the source what the item is when no scan has recorded it', async () => {
    await world.real.db.upsertMany(ITEMS, ['id'], [{ ...(await row(FILM)), sourceSays: null }])
    await set(RIGHT_FILM)

    expect((await choices())[0]?.sourceSays).toMatchObject({ tmdbId: HARBOR.tmdbId })
  })

  it('is checked for a choice made while the scan that found the other film was reading', async () => {
    world.films = [LANTERN, OTHER_ROW]
    const held = world.tmdb.hold(OTHER_FILM)
    await world.real.db.deleteWhere('media-library:matches', { whereNotIn: { key: ['none'] } })
    const scanning = world.scan()
    await held.asked
    // Chosen against the row of the old film, which is what the screen still shows.
    await set(RIGHT_FILM)
    held.release()
    await scanning

    expect(await choices()).toEqual([])
    expect(await row(FILM)).toMatchObject({ tmdbId: OTHER_FILM, title: 'Paper Lantern' })
  })

  it('is kept while its item is gone, and forgotten after 90 days', async () => {
    await set(RIGHT_FILM)
    world.films = [OTHER_ROW]
    await world.scan()
    world.later = 89 * DAY
    await world.scan()
    expect(await choices()).toHaveLength(1)

    world.later = 91 * DAY
    await world.scan()
    expect(await choices()).toEqual([])
  })

  it('counts the 90 days again for an item that came back', async () => {
    await set(RIGHT_FILM)
    world.films = [OTHER_ROW]
    await world.scan()
    world.films = [HARBOR, OTHER_ROW]
    await world.scan()

    expect(await row(FILM)).toMatchObject({ tmdbId: RIGHT_FILM })
    expect((await choices())[0]?.goneAt ?? null).toBeNull()
  })
})
