import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { createSubtitleService, OnlineSubtitleStore } from '../online-subtitles.js'
import type { OpenSubtitlesClient, OpenSubtitlesQuota } from '../opensubtitles.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const ITEM = 'arr-movies:m:7'
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n'

function fakeClient(quota: { value: OpenSubtitlesQuota | null }) {
  const searched: unknown[] = []
  const client: OpenSubtitlesClient = {
    quota: () => quota.value,
    search: async (query) => {
      searched.push(query)
      return []
    },
    download: async () => {
      quota.value = { remaining: 19, resetAt: 1_800_000_000_000 }
      return { content: SRT }
    },
  }
  return { client, searched }
}

describe('online subtitles', () => {
  let real: RealDb
  let dir: string
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
    dir = mkdtempSync(join(tmpdir(), 'dominevo-onlinesubs-'))
  })
  afterEach(() => {
    real.close()
    rmSync(dir, { recursive: true, force: true })
  })

  async function rig() {
    // The media folder lists nothing: only the online store can supply a sidecar.
    const store = new LibraryStore(real.db, logger, undefined, undefined, async () => new Map())
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    const online = new OnlineSubtitleStore(dir)
    store.attachOnlineSubtitles(online)
    const quota: { value: OpenSubtitlesQuota | null } = { value: null }
    const { client, searched } = fakeClient(quota)
    const service = createSubtitleService({
      lookup: (id) => store.subtitleLookup(id),
      client,
      store: online,
      configured: async () => true,
      logger,
      hash: async () => 'abcdef0123456789',
    })
    return { store, service, searched }
  }

  it('a fetched subtitle is a sidecar the existing lister returns, and getItem exposes it', async () => {
    const { store, service } = await rig()
    expect(await store.subtitleSidecars(ITEM)).toEqual([])
    const track = await service.fetch(ITEM, 777, 'en')
    const listed = await store.subtitleSidecars(ITEM)
    expect(listed.map((sidecar) => sidecar.id)).toEqual([track.id])
    expect(listed[0]).toMatchObject({ language: 'en', format: 'srt' })
    expect(track.path).toBe(`/addon/media-library/subtitle/${ITEM}/${track.id}`)
    const detail = await store.getItem('ann', ITEM)
    expect(detail?.externalSubtitles.map((subtitle) => subtitle.id)).toEqual([track.id])
  })

  it('search asks with the ids of the item and the moviehash of its file', async () => {
    const { service, searched } = await rig()
    await service.search(ITEM, 'en')
    expect(searched).toEqual([
      expect.objectContaining({
        kind: 'movie',
        language: 'en',
        moviehash: 'abcdef0123456789',
      }),
    ])
  })

  it('the quota is unknown before a download and read from its answer after', async () => {
    const { service } = await rig()
    expect(await service.quota()).toEqual({ configured: true, remaining: null, resetAt: null })
    await service.fetch(ITEM, 1)
    expect(await service.quota()).toEqual({
      configured: true,
      remaining: 19,
      resetAt: 1_800_000_000_000,
    })
  })

  it('an unknown item is refused before anything is requested', async () => {
    const { service, searched } = await rig()
    await expect(service.search('nope', 'en')).rejects.toMatchObject({ code: 'not-found' })
    expect(searched).toEqual([])
  })
})
