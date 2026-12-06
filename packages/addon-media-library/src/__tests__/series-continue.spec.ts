import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import { CONTINUE_FINISHED_MAX_ROWS, LibraryStore } from '../library-store.js'
import { newItem } from '../new-item.js'
import { ITEMS, PROGRESS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const A = 'folder:s:1'
const B = 'folder:s:2'
const ep = (series: string, season: number, n: number): string => `${series}:e:${season}${n}`

describe('Up next in continue watching, over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore

  async function seed(series: string, episodes: readonly (readonly [number, number])[]) {
    const rows = [
      newItem({ id: series, kind: 'series', title: series, sourceId: 'folder', topLevel: true }),
      ...episodes.map(([season, n]) =>
        newItem({
          id: ep(series, season, n),
          kind: 'episode',
          title: `S${season}E${n}`,
          sourceId: 'folder',
          topLevel: false,
          parentId: series,
          seasonNumber: season,
          episodeNumber: n,
          filePath: `/lib/${series}/S${season}E${n}.mkv`,
        }),
      ),
    ]
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      rows.map(({ addedHint: _a, titlePlaceholder: _t, ...row }) => ({
        ...row,
        addedAt: 1,
        seenAt: 1,
      })),
    )
  }
  const finish = (id: string, at: number) => store.markWatched('ann', { itemId: id, updatedAt: at })
  const ids = async (limit?: number) =>
    (await store.listContinue('ann', limit)).map((entry) => [entry.item.id, entry.upNext] as const)

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger())
    await store.init()
  })
  afterEach(() => real.close())

  it('after finishing an episode the next one is offered, marked up next, at position 0', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
    ])
    await finish(ep(A, 1, 1), 100)
    const [entry] = await store.listContinue('ann')
    expect(entry?.item.id).toBe(ep(A, 1, 2))
    expect(entry?.upNext).toBe(true)
    expect(entry?.progress).toMatchObject({ positionMs: 0, watched: false, updatedAt: 100 })
  })

  it('rolls over to the first episode of the next season; season 0 is never offered', async () => {
    await seed(A, [
      [0, 1],
      [1, 1],
      [2, 1],
    ])
    await finish(ep(A, 1, 1), 100)
    expect(await ids()).toEqual([[ep(A, 2, 1), true]])
    await store.markWatched('ann', { itemId: ep(A, 0, 1), updatedAt: 200 })
    expect(await ids()).toEqual([[ep(A, 2, 1), true]])
  })

  it('a finished series offers nothing', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
    ])
    await finish(ep(A, 1, 1), 100)
    await finish(ep(A, 1, 2), 200)
    expect(await ids()).toEqual([])
  })

  it('an episode blocked for the caller is not offered', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
    ])
    await finish(ep(A, 1, 1), 100)
    await store.setItemBlocks(A, ['ann'])
    expect(await ids()).toEqual([])
  })

  it('a series with an in-progress episode appears once, as that episode', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
      [1, 3],
    ])
    await finish(ep(A, 1, 1), 100)
    await store.setProgress('ann', {
      itemId: ep(A, 1, 2),
      positionMs: 5_000,
      durationMs: 60_000,
      updatedAt: 200,
    })
    expect(await ids()).toEqual([[ep(A, 1, 2), false]])
  })

  it('an older in-progress episode is not doubled by the up-next of a later finished one', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
      [1, 3],
    ])
    await store.setProgress('ann', {
      itemId: ep(A, 1, 1),
      positionMs: 5_000,
      durationMs: 60_000,
      updatedAt: 100,
    })
    await finish(ep(A, 1, 2), 200)
    expect(await ids()).toEqual([[ep(A, 1, 1), false]])
  })

  it('is ordered with in-progress rows by the row that produced it, and the limit is honoured', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
    ])
    await seed(B, [
      [1, 1],
      [1, 2],
    ])
    await finish(ep(A, 1, 1), 100)
    await store.setProgress('ann', {
      itemId: ep(B, 1, 1),
      positionMs: 1_000,
      durationMs: 60_000,
      updatedAt: 200,
    })
    expect(await ids()).toEqual([
      [ep(B, 1, 1), false],
      [ep(A, 1, 2), true],
    ])
    expect(await ids(1)).toEqual([[ep(B, 1, 1), false]])
  })

  it('the limit is filled even when the newest rows are watched episodes of finished series', async () => {
    await seed(A, [[1, 1]])
    await seed(B, [
      [1, 1],
      [1, 2],
    ])
    await finish(ep(B, 1, 1), 100)
    await finish(ep(A, 1, 1), 300)
    expect(await ids(1)).toEqual([[ep(B, 1, 2), true]])
  })

  it('only an episode with a file is offered: a missing-file one is skipped for the next with a file', async () => {
    await seed(A, [
      [1, 1],
      [1, 2],
      [1, 3],
    ])
    const [gap] = await store.queryItems({ where: { id: ep(A, 1, 2) } })
    if (gap === undefined) throw new Error('fixture missing')
    await real.db.upsertMany(ITEMS, ['id'], [{ ...gap, filePath: null }])
    await finish(ep(A, 1, 1), 100)
    expect(await ids()).toEqual([[ep(A, 1, 3), true]])
    const [last] = await store.queryItems({ where: { id: ep(A, 1, 3) } })
    if (last === undefined) throw new Error('fixture missing')
    await real.db.upsertMany(ITEMS, ['id'], [{ ...last, filePath: null }])
    expect(await ids()).toEqual([])
  })

  it('a deep watch history is read only up to the cap and still gives the right entries', async () => {
    const total = CONTINUE_FINISHED_MAX_ROWS * 3
    await seed(
      A,
      Array.from({ length: total + 1 }, (_, i) => [1, i + 1] as const),
    )
    await seed(B, [[1, 1]])
    await real.db.upsertMany(
      PROGRESS,
      ['userId', 'itemId'],
      Array.from({ length: total }, (_, i) => ({
        userId: 'ann',
        itemId: ep(A, 1, i + 1),
        positionMs: 0,
        durationMs: 1,
        updatedAt: i + 1,
        watched: true,
      })),
    )
    await store.setProgress('ann', {
      itemId: ep(B, 1, 1),
      positionMs: 1_000,
      durationMs: 60_000,
      updatedAt: total + 10,
    })
    const read = vi.spyOn(store, 'queryProgress')
    expect(await ids(5)).toEqual([
      [ep(B, 1, 1), false],
      [ep(A, 1, total + 1), true],
    ])
    const finishedOffsets = read.mock.calls
      .map(([filter]) => filter)
      .filter((filter) => filter?.where?.['watched'] === true)
      .map((filter) => filter?.offset ?? 0)
    expect(Math.max(...finishedOffsets)).toBeLessThan(CONTINUE_FINISHED_MAX_ROWS)
  })
})
