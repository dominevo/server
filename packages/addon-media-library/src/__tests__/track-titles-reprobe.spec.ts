/**
 * Files probed before track titles were read are probed again a few at each scan, never the whole
 * library at once (planning#1798). Until then their tracks are served without a title.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { FILES } from '../rows.js'
import { PROBE_RETRY_MS, scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

describe('track titles of files probed before they were read', () => {
  let real: RealDb
  let logger: ReturnType<typeof recordingLogger>
  beforeEach(async () => {
    real = await openRealDb()
    logger = recordingLogger()
  })
  afterEach(() => real.close())

  /** A library as the previous version left it: its streams carry no title. */
  async function aged() {
    const store = new LibraryStore(real.db, logger)
    await store.init()
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const rows = await store.queryFiles({})
    expect(rows.length).toBe(2)
    await real.db.upsertMany(
      FILES,
      ['path'],
      rows.map((row) => ({
        ...row,
        streams: row.streams.map(({ title: _title, isHearingImpaired: _hi, ...rest }) => rest),
      })),
    )
    rig.probed.length = 0
    logger.lines.length = 0
    return { store, rig }
  }

  it('are served with no title meanwhile, not as unread files', async () => {
    const { store } = await aged()
    const detail = await store.getItem('ann', 'arr-movies:m:7')
    expect(detail?.file?.probed).toBe(true)
    expect(detail?.file?.streams.map((s) => [s.title, s.isHearingImpaired])).toEqual([
      [null, false],
    ])
  })

  it('are probed again a bounded number at each scan, once', async () => {
    const { store, rig } = await aged()
    const scan = () => scanLibrary({ ...rig.deps, titleReprobesPerScan: 1 }, ARR_SOURCES)
    await scan()
    expect(rig.probed).toHaveLength(1)
    await scan()
    expect(new Set(rig.probed).size).toBe(2)
    await scan()
    expect(rig.probed).toHaveLength(2)
    const rows = await store.queryFiles({})
    expect(rows.every((row) => row.streams.every((s) => s.title === null))).toBe(true)
    const counted = logger.lines.filter((l) => l.message.includes('to read their track titles'))
    expect(counted.map((l) => l.meta)).toEqual([
      { count: 1, left: 1 },
      { count: 1, left: 0 },
    ])
  })

  it('starts from the files whose tracks only a title tells apart', async () => {
    const { store, rig } = await aged()
    const rows = [...(await store.queryFiles({}))].sort((a, b) => a.path.localeCompare(b.path))
    const [other, alike] = rows
    const stream = alike?.streams[0]
    if (other === undefined || alike === undefined || stream === undefined) throw new Error('rows')
    const subtitle = { ...stream, kind: 'subtitle' as const, language: 'chi' }
    await real.db.upsertMany(
      FILES,
      ['path'],
      [
        { ...other, probedAt: 1 },
        { ...alike, probedAt: 2, streams: [subtitle, { ...subtitle, index: 9 }] },
      ],
    )
    const now = () => 2 + PROBE_RETRY_MS
    await scanLibrary({ ...rig.deps, now, titleReprobesPerScan: 1 }, ARR_SOURCES)
    expect(rig.probed).toEqual([alike.path])
  })

  it('a re-probe that fails keeps the row and lets the other files have their turn', async () => {
    const { store, rig } = await aged()
    const asked: string[] = []
    const failing = {
      ...rig.deps,
      titleReprobesPerScan: 1,
      probe: async (path: string) => {
        asked.push(path)
        throw new Error('ffmpeg unavailable')
      },
    }
    await scanLibrary(failing, ARR_SOURCES)
    await scanLibrary(failing, ARR_SOURCES)
    expect(new Set(asked).size).toBe(2)
    const rows = await store.queryFiles({})
    expect(rows.map((row) => row.probeOk)).toEqual([true, true])
    expect(rows.every((row) => row.streams.length === 1)).toBe(true)
    const failed = logger.lines.filter((l) => l.message.startsWith('track titles probe failed'))
    expect(failed).toHaveLength(2)
    expect(failed[0]?.tags).toHaveProperty('itemId')
  })
})
