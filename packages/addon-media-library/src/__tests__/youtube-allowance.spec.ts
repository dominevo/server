import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_DATA_MAX_AGE_MS } from '../youtube/cache.js'
import {
  keyIdOf,
  nextPacificMidnight,
  PERSON_READS_PER_DAY,
  PERSON_SEARCHES_PER_DAY,
  SEARCHES_PER_DAY,
} from '../youtube/quota.js'
import { GONE_FRESH_MS } from '../youtube/reads.js'
import { YT_FOLLOWS, YT_QUOTA, YT_SHARES } from '../youtube/rows.js'
import { SUBSCRIPTIONS_FRESH_MS } from '../youtube/accounts.js'
import { channelId, videoId } from './youtube-fake.js'
import { ANN, BEA, START, TEST_KEY, youtubeRig, type YoutubeRig } from './youtube-rig.js'

describe('YouTube in Media: the day’s allowance is shared and not spent twice', () => {
  let rig: YoutubeRig
  beforeEach(async () => {
    rig = await youtubeRig()
    const { google } = rig
    google.addChannel(1, [google.video(1, 1), google.video(2, 1)], '@bakers')
    google.searches.set('bread', { channelIds: [], videoIds: [videoId(1)] })
    google.searches.set('rolls', { channelIds: [], videoIds: [videoId(2)] })
  })
  afterEach(() => rig.close())

  const provider = () => rig.youtube.provider
  const used = async (): Promise<{ searches: number; reads: number }> => {
    const status = await provider().getOverview({ caller: ANN })
    if (!status.ok) throw new Error(status.reason)
    return { searches: status.quota.searches.used, reads: status.quota.reads.used }
  }
  const shareOf = async (userId: string): Promise<{ searches: unknown; reads: unknown }> => {
    const [row] = await rig.real.db.query(YT_SHARES, { where: { userId } })
    return { searches: row?.['searches'] ?? 0, reads: row?.['reads'] ?? 0 }
  }
  const holdGoogle = (): (() => void) => {
    let release = (): void => undefined
    rig.google.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    return () => {
      rig.google.hold = null
      release()
    }
  }
  const setHomeCount = (searches: number, reads: number): Promise<void> =>
    rig.real.db.upsertMany(
      YT_QUOTA,
      ['keyId', 'day'],
      [
        {
          keyId: keyIdOf(TEST_KEY),
          day: '2027-01-01',
          searches,
          reads,
          searchesRefused: false,
          readsRefused: false,
        },
      ],
    )

  it('asks Google once when the same thing is asked for twice at the same time', async () => {
    const release = holdGoogle()
    const videos = Promise.all([
      provider().getVideo({ caller: ANN, videoId: videoId(1) }),
      provider().getVideo({ caller: BEA, videoId: videoId(1) }),
    ])
    const handles = Promise.all([
      provider().openLink({ caller: ANN, url: '@bakers' }),
      provider().openLink({ caller: BEA, url: '@bakers' }),
    ])
    await vi.waitFor(() => expect(rig.google.calls.length).toBe(2))
    release()
    const [one, two] = await videos
    expect(one).toMatchObject({ ok: true })
    expect(two).toEqual(one)
    for (const link of await handles) expect(link).toMatchObject({ ok: true, kind: 'channel' })
    expect(rig.google.count('videos')).toBe(1)
    expect(rig.google.count('channels')).toBe(1)
    expect((await used()).reads).toBe(2)
    // A search under way is joined the same way.
    const again = holdGoogle()
    const searches = Promise.all([
      provider().search({ caller: ANN, query: 'rolls' }),
      provider().search({ caller: BEA, query: ' Rolls ' }),
    ])
    await vi.waitFor(() => expect(rig.google.count('search')).toBe(1))
    again()
    for (const found of await searches) expect(found).toMatchObject({ ok: true })
    expect(rig.google.count('search')).toBe(1)
    expect((await used()).searches).toBe(1)
  })

  it('takes the call from the allowance before it is sent: two askers at once cannot both have the last one', async () => {
    await setHomeCount(SEARCHES_PER_DAY - 1, 0)
    const release = holdGoogle()
    const both = Promise.all([
      provider().search({ caller: ANN, query: 'bread' }),
      provider().search({ caller: BEA, query: 'rolls' }),
    ])
    await vi.waitFor(() => expect(rig.google.count('search')).toBe(1))
    release()
    const answers = await both
    expect(answers.filter((answer) => answer.ok)).toHaveLength(1)
    expect(answers.find((answer) => !answer.ok)).toEqual({
      ok: false,
      reason: 'searches-finished',
      until: nextPacificMidnight(START),
    })
    expect(rig.google.count('search')).toBe(1)
    expect((await used()).searches).toBe(SEARCHES_PER_DAY)
    // The one refused did not use the person's share either.
    const shares = [await shareOf('ann'), await shareOf('bea')].map((share) => share.searches)
    expect(shares.sort()).toEqual([0, 1])
  })

  it('gives the call back when nothing left this machine, and keeps it counted when Google was asked', async () => {
    rig.google.offline = true
    expect(await provider().search({ caller: ANN, query: 'bread' })).toMatchObject({
      ok: false,
      reason: 'unreachable',
    })
    expect(rig.google.calls).toEqual([])
    expect(await used()).toEqual({ searches: 0, reads: 0 })
    expect(await shareOf('ann')).toEqual({ searches: 0, reads: 0 })
    // Sent and not answered: Google may have counted it.
    rig.google.offline = false
    rig.google.down = true
    await provider().search({ caller: ANN, query: 'bread' })
    expect(rig.google.count('search')).toBe(1)
    expect(await used()).toEqual({ searches: 1, reads: 0 })
    expect(await shareOf('ann')).toEqual({ searches: 1, reads: 0 })
  })

  it('remembers for a while a video, a handle and a channel Google does not know', async () => {
    const asks = async (): Promise<void> => {
      expect(await provider().getVideo({ caller: ANN, videoId: videoId(404) })).toMatchObject({
        reason: 'not-found',
      })
      expect(await provider().openLink({ caller: ANN, url: '@nobody-here' })).toMatchObject({
        reason: 'not-found',
      })
      expect(await provider().getChannel({ caller: ANN, channelId: channelId(404) })).toMatchObject(
        { reason: 'not-found' },
      )
    }
    await asks()
    expect(rig.google.calls).toHaveLength(3)
    await asks()
    await asks()
    expect(rig.google.calls).toHaveLength(3)
    expect((await used()).reads).toBe(3)
    // After a while they are asked about again: the video may have been published meanwhile.
    rig.google.addChannel(2, [rig.google.video(404, 2)])
    rig.state.now += GONE_FRESH_MS + 1000
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(404) })).toMatchObject({
      ok: true,
    })
    expect(rig.google.calls).toHaveLength(4)
  })

  it('reads a further page only with a cursor it handed out itself, for the same thing', async () => {
    const before = rig.google.calls.length
    expect(await provider().search({ caller: ANN, query: 'bread', pageToken: 'made-up' })).toEqual({
      ok: false,
      reason: 'not-found',
      until: null,
    })
    expect(
      await provider().getChannel({ caller: ANN, channelId: channelId(1), pageToken: 'made-up' }),
    ).toMatchObject({ ok: false, reason: 'not-found' })
    // Only the channel itself was read: no list was asked for with that cursor.
    expect(rig.google.count('search')).toBe(0)
    expect(rig.google.count('playlistItems')).toBe(0)
    expect(rig.google.calls.length).toBe(before + 1)
    expect((await used()).searches).toBe(0)
    rig.google.searchNextPage.set('bread', 'CURSOR-2')
    const first = await provider().search({ caller: ANN, query: 'bread' })
    if (!first.ok) throw new Error(first.reason)
    expect(first.nextPageToken).toBe('CURSOR-2')
    // The cursor of one text is not taken for another.
    expect(
      await provider().search({ caller: ANN, query: 'rolls', pageToken: 'CURSOR-2' }),
    ).toMatchObject({ ok: false, reason: 'not-found' })
    expect(rig.google.count('search')).toBe(1)
    expect(
      await provider().search({ caller: BEA, query: 'bread', pageToken: 'CURSOR-2' }),
    ).toMatchObject({ ok: true, cached: false })
    expect(rig.google.count('search')).toBe(2)
    const paged = rig.google.calls.filter((call) => call.resource === 'search').at(-1)
    expect(paged?.query['pageToken']).toBe('CURSOR-2')
  })

  it('gives each person a share of the searches: one person cannot end the home’s day', async () => {
    for (let n = 0; n < PERSON_SEARCHES_PER_DAY; n += 1) {
      const found = await provider().search({ caller: ANN, query: `q${String(n)}` })
      expect(found.ok).toBe(true)
    }
    expect(await provider().search({ caller: ANN, query: 'one more' })).toEqual({
      ok: false,
      reason: 'share-finished',
      until: nextPacificMidnight(START),
    })
    expect(rig.google.count('search')).toBe(PERSON_SEARCHES_PER_DAY)
    expect((await used()).searches).toBe(PERSON_SEARCHES_PER_DAY)
    // Everybody else goes on, and what the hub already holds is still answered to the first.
    expect(await provider().search({ caller: BEA, query: 'one more' })).toMatchObject({ ok: true })
    expect(await provider().search({ caller: ANN, query: 'one more' })).toMatchObject({
      ok: true,
      cached: true,
    })
    expect(await provider().search({ caller: ANN, query: 'q3' })).toMatchObject({ cached: true })
    // The share comes back with the Pacific day, and survives a restart until then.
    expect(await rig.restarted().provider.search({ caller: ANN, query: 'another' })).toMatchObject({
      reason: 'share-finished',
    })
    rig.state.now = nextPacificMidnight(START) + 1000
    expect(await provider().search({ caller: ANN, query: 'another' })).toMatchObject({ ok: true })
  })

  it('gives each person a share of the other reads, and the scheduled read is nobody’s', async () => {
    await rig.real.db.upsertMany(
      YT_SHARES,
      ['userId', 'day'],
      [{ userId: 'ann', day: '2027-01-01', searches: 0, reads: PERSON_READS_PER_DAY }],
    )
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(1) })).toEqual({
      ok: false,
      reason: 'share-finished',
      until: nextPacificMidnight(START),
    })
    expect(rig.google.calls).toEqual([])
    expect(await provider().getVideo({ caller: BEA, videoId: videoId(1) })).toMatchObject({
      ok: true,
    })
    expect(await shareOf('bea')).toEqual({ searches: 0, reads: 1 })
    await rig.real.db.upsertMany(
      YT_FOLLOWS,
      ['userId', 'channelId'],
      [{ userId: 'ann', channelId: channelId(1), followedAt: START }],
    )
    expect(await rig.youtube.schedule.run()).toMatchObject({ ran: true, channels: 1 })
    expect(await shareOf('ann')).toEqual({ searches: 0, reads: PERSON_READS_PER_DAY })
    expect(rig.logger.lines.some((line) => line.message.includes('share of the day'))).toBe(true)
  })

  it('serves nothing it read more than 30 days ago, a person’s subscriptions included', async () => {
    rig.google.subscriptions = [channelId(1)]
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    rig.google.deviceApproved = 'approved'
    rig.state.now += 5000
    await provider().getSignIn({ caller: ANN, attemptId: started.attemptId })
    expect(await provider().listSubscriptions({ caller: ANN })).toMatchObject({ ok: true })
    // Google cannot be asked: what is held is answered, up to 30 days old and no older.
    rig.google.quotaExceeded.add('subscriptions')
    rig.state.now += SUBSCRIPTIONS_FRESH_MS * 3
    expect(await provider().listSubscriptions({ caller: ANN })).toMatchObject({ ok: true })
    rig.state.now = nextPacificMidnight(START + API_DATA_MAX_AGE_MS) + 1000
    expect(await provider().listSubscriptions({ caller: ANN })).toMatchObject({
      ok: false,
      reason: 'reads-finished',
    })
  })
})
