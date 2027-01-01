import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_DATA_MAX_AGE_MS } from '../youtube/cache.js'
import {
  keyIdOf,
  nextPacificMidnight,
  pacificDay,
  PERSON_SEARCHES_PER_DAY,
  PersonShares,
  READS_PER_DAY,
  SEARCHES_PER_DAY,
} from '../youtube/quota.js'
import { YT_CACHE, YT_FOLLOWS, YT_QUOTA } from '../youtube/rows.js'
import { keyCheckMessage } from '../youtube/settings-section.js'
import { youtubeCheckAnswer } from '../youtube/wiring.js'
import { channelId, videoId } from './youtube-fake.js'
import { ANN, BEA, KID, ROOT, START, TEST_KEY, youtubeRig, type YoutubeRig } from './youtube-rig.js'

const HOUR = 3_600_000

describe('YouTube in Media: the counted reads', () => {
  let rig: YoutubeRig
  beforeEach(async () => {
    rig = await youtubeRig()
    const { google } = rig
    google.addChannel(1, [
      google.video(1, 1, { madeForKids: true }),
      google.video(2, 1, { madeForKids: false }),
      google.video(3, 1),
    ])
    google.searches.set('bread', {
      channelIds: [channelId(1)],
      videoIds: [videoId(1), videoId(2), videoId(3)],
    })
  })
  afterEach(() => rig.close())

  const provider = () => rig.youtube.provider

  it('answers a search with channels and videos, and counts one search and the reads it made', async () => {
    const result = await provider().search({ caller: ANN, query: 'bread' })
    if (!result.ok) throw new Error(result.reason)
    expect(result.channels.map((channel) => channel.channelId)).toEqual([channelId(1)])
    expect(result.videos.map((video) => video.videoId)).toEqual([
      videoId(1),
      videoId(2),
      videoId(3),
    ])
    expect(result.videos[0]).toMatchObject({
      durationSec: 760,
      channelTitle: 'Channel 1',
      live: 'none',
    })
    expect(result.cached).toBe(false)
    // search.list is its own bucket; videos.list and channels.list cost one read each.
    expect(result.quota.searches).toEqual({ used: 1, limit: SEARCHES_PER_DAY })
    expect(result.quota.reads).toEqual({ used: 2, limit: READS_PER_DAY })
  })

  it('does not pay for the same search twice', async () => {
    await provider().search({ caller: ANN, query: 'bread' })
    const again = await provider().search({ caller: BEA, query: '  BREAD ' })
    if (!again.ok) throw new Error(again.reason)
    expect(again.cached).toBe(true)
    expect(rig.google.count('search')).toBe(1)
    expect(rig.google.count('videos')).toBe(1)
    expect(again.quota.searches.used).toBe(1)
  })

  it('carries madeForKids as true, false or unknown, and a kids-only search leaves the unknown out', async () => {
    const all = await provider().search({ caller: ANN, query: 'bread' })
    if (!all.ok) throw new Error(all.reason)
    expect(all.videos.map((video) => video.madeForKids)).toEqual([true, false, null])
    const kids = await provider().search({ caller: ANN, query: 'bread', madeForKidsOnly: true })
    if (!kids.ok) throw new Error(kids.reason)
    expect(kids.videos.map((video) => video.videoId)).toEqual([videoId(1)])
    expect(kids.channels).toEqual([])
  })

  it('says "no key" instead of an empty list, and calls nobody', async () => {
    rig.state.settings = { ...rig.state.settings, apiKey: '' }
    expect(await provider().search({ caller: ANN, query: 'bread' })).toEqual({
      ok: false,
      reason: 'no-key',
      until: null,
    })
    expect(await provider().getChannel({ caller: ANN, channelId: channelId(1) })).toMatchObject({
      ok: false,
      reason: 'no-key',
    })
    expect(rig.google.calls).toEqual([])
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({
      ok: true,
      key: 'missing',
    })
  })

  it('stops at 100 searches a day and says until when; the count survives a restart', async () => {
    for (let n = 0; n < SEARCHES_PER_DAY; n += 1) {
      // Two people, so neither comes to the end of their own share first.
      const caller = n % 2 === 0 ? ANN : BEA
      const result = await provider().search({ caller, query: `q${String(n)}` })
      expect(result.ok).toBe(true)
    }
    const after = rig.restarted().provider
    const refused = await after.search({ caller: ROOT, query: 'one more' })
    expect(refused).toEqual({
      ok: false,
      reason: 'searches-finished',
      until: nextPacificMidnight(START),
    })
    expect(rig.google.count('search')).toBe(SEARCHES_PER_DAY)
    // Other reads go on: a pasted link costs one read and no search.
    const link = await after.openLink({ caller: ANN, url: `https://youtu.be/${videoId(2)}` })
    expect(link).toMatchObject({ ok: true, kind: 'video' })
    // The next Pacific day the searches are back.
    rig.state.now = nextPacificMidnight(START) + 1000
    expect((await after.search({ caller: ANN, query: 'one more' })).ok).toBe(true)
  })

  it('counts per key: a new key starts its own day and the former key keeps its counts', async () => {
    await provider().search({ caller: ANN, query: 'bread' })
    await provider().follow({ caller: ANN, channelId: channelId(1) })
    rig.google.keys.add('second-key-BBBB')
    rig.state.settings = { ...rig.state.settings, apiKey: 'second-key-BBBB' }
    const status = await provider().getOverview({ caller: ANN })
    if (!status.ok) throw new Error(status.reason)
    expect(status.quota.searches.used).toBe(0)
    // What was read with the former key is still held, and so is who follows what.
    const again = await provider().search({ caller: ANN, query: 'bread' })
    expect(again).toMatchObject({ ok: true, cached: true })
    expect(await rig.real.db.count(YT_FOLLOWS)).toBe(1)
    const rows = await rig.real.db.query(YT_QUOTA, { where: { keyId: keyIdOf(TEST_KEY) } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ day: pacificDay(START), searches: 1 })
    // The key itself is stored nowhere in the counts.
    expect(JSON.stringify(await rig.real.db.query(YT_QUOTA))).not.toContain(TEST_KEY)
  })

  it('names a refused key, and the status shows it until a call succeeds', async () => {
    rig.state.settings = { ...rig.state.settings, apiKey: 'wrong-key' }
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(1) })).toEqual({
      ok: false,
      reason: 'key-refused',
      until: null,
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ key: 'refused' })
    expect(await provider().checkKey({ caller: ANN })).toEqual({
      result: 'key-refused',
      detail: 'API_KEY_INVALID',
    })
    rig.state.settings = { ...rig.state.settings, apiKey: TEST_KEY }
    expect(await provider().checkKey({ caller: ANN })).toEqual({ result: 'works', detail: null })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ key: 'set' })
  })

  it('says "not reachable" when Google does not answer, and still serves what it holds', async () => {
    rig.google.down = true
    expect(await provider().search({ caller: ANN, query: 'bread' })).toMatchObject({
      ok: false,
      reason: 'unreachable',
    })
    rig.google.down = false
    await provider().search({ caller: ANN, query: 'bread' })
    rig.state.now += 25 * HOUR
    rig.google.down = true
    expect(await provider().search({ caller: ANN, query: 'bread' })).toMatchObject({
      ok: true,
      cached: true,
    })
  })

  it('closes the day when Google itself says the allowance is used up', async () => {
    rig.google.quotaExceeded.add('videos')
    const refused = await provider().getVideo({ caller: ANN, videoId: videoId(1) })
    expect(refused).toEqual({
      ok: false,
      reason: 'reads-finished',
      until: nextPacificMidnight(START),
    })
    rig.google.quotaExceeded.clear()
    const before = rig.google.calls.length
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(1) })).toMatchObject({
      reason: 'reads-finished',
    })
    expect(rig.google.calls.length).toBe(before)
  })

  it('sends the key in a header and never in an address or a log line', async () => {
    await provider().search({ caller: ANN, query: 'bread' })
    await provider().checkKey({ caller: ANN })
    expect(rig.google.calls.length).toBeGreaterThan(0)
    for (const call of rig.google.calls) {
      expect(call.url).not.toContain(TEST_KEY)
      expect(call.headers['x-goog-api-key']).toBe(TEST_KEY)
    }
    expect(JSON.stringify(rig.logger.lines)).not.toContain(TEST_KEY)
  })

  it('opens a pasted link: a video, a channel, a handle; anything else is refused by name', async () => {
    rig.google.addChannel(2, [], '@maker')
    const open = (url: string) => provider().openLink({ caller: ANN, url })
    expect(await open(`https://www.youtube.com/watch?v=${videoId(1)}&t=4s`)).toMatchObject({
      kind: 'video',
      video: { videoId: videoId(1), description: 'About Video 1' },
    })
    expect(await open(`youtube.com/shorts/${videoId(2)}`)).toMatchObject({ kind: 'video' })
    expect(await open(`https://www.youtube.com/channel/${channelId(1)}`)).toMatchObject({
      kind: 'channel',
      channel: { channelId: channelId(1), videoCount: 3 },
    })
    expect(await open('https://www.youtube.com/@maker')).toMatchObject({
      kind: 'channel',
      channel: { channelId: channelId(2) },
    })
    expect(await open('https://example.com/watch?v=abc')).toEqual({
      ok: false,
      reason: 'invalid-link',
      until: null,
    })
    expect(await open(`https://youtu.be/${videoId(99)}`)).toMatchObject({ reason: 'not-found' })
    expect(rig.google.count('search')).toBe(0)
  })

  it('shows a channel with its videos and its live ones', async () => {
    rig.google.addChannel(3, [
      rig.google.video(31, 3, { live: 'live', viewers: 212 }),
      rig.google.video(32, 3),
    ])
    const page = await provider().getChannel({ caller: ANN, channelId: channelId(3) })
    if (!page.ok) throw new Error(page.reason)
    expect(page.channel).toMatchObject({ title: 'Channel 3', videoCount: 2, followed: false })
    expect(page.videos.map((video) => video.videoId)).toEqual([videoId(31), videoId(32)])
    const live = await provider().getChannel({ caller: ANN, channelId: channelId(3), tab: 'live' })
    if (!live.ok) throw new Error(live.reason)
    expect(live.videos).toEqual([
      expect.objectContaining({
        videoId: videoId(31),
        live: 'live',
        viewers: 212,
        durationSec: null,
      }),
    ])
  })

  it('leaves the follows of a person held to an age limit as they are when that person asks to unfollow', async () => {
    await provider().follow({ caller: KID, channelId: channelId(1) })
    rig.state.limits.set('kid', 12)
    expect(await provider().unfollow({ caller: KID, channelId: channelId(1) })).toEqual({
      ok: false,
      reason: 'age-limit',
      until: null,
    })
    expect(await rig.real.db.count(YT_FOLLOWS)).toBe(1)
  })

  it('tells a switched-off API, a thing Google will not show and a refused key apart', async () => {
    // The API is off in the project: said by name, and the key is not marked refused.
    rig.google.apiDisabled = true
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(1) })).toEqual({
      ok: false,
      reason: 'api-not-enabled',
      until: null,
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ key: 'set' })
    const check = await provider().checkKey({ caller: ANN })
    expect(check).toEqual({ result: 'api-not-enabled', detail: 'SERVICE_DISABLED' })
    expect(keyCheckMessage(check)).toContain('is not enabled in its Google project')
    rig.google.apiDisabled = false
    // Google will not show this one thing: it reads as not found, and the key stays good.
    rig.google.forbidden.set('videos', 'forbidden')
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(1) })).toMatchObject({
      reason: 'not-found',
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ key: 'set' })
    // The key itself is restricted: only this marks it refused.
    rig.google.forbidden.set('videos', 'API_KEY_SERVICE_BLOCKED')
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(2) })).toMatchObject({
      reason: 'key-refused',
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ key: 'refused' })
  })

  it('words every answer of the key check, and never with the key', () => {
    const results = [
      'works',
      'no-key',
      'key-refused',
      'api-not-enabled',
      'reads-finished',
      'unreachable',
    ] as const
    const texts = results.map((result) => keyCheckMessage({ result, detail: 'someReason' }))
    expect(new Set(texts).size).toBe(results.length)
    for (const text of texts) expect(text.length).toBeGreaterThan(20)
    expect(texts[2]).toContain('Google refused the key (someReason)')
    expect(texts[2]).not.toContain('enabled')
    expect(texts[3]).toContain('console.cloud.google.com')
    expect(texts[4]).toContain('midnight Pacific Time')
    expect(youtubeCheckAnswer({ result: 'api-not-enabled', detail: null })).toEqual({
      started: false,
      message: keyCheckMessage({ result: 'api-not-enabled', detail: null }),
    })
  })

  it('refuses a person held to an age limit on every method, with the reason, and calls nobody', async () => {
    rig.state.limits.set('kid', 12)
    const p = provider()
    const refusals = [
      await p.getOverview({ caller: KID }),
      await p.search({ caller: KID, query: 'bread' }),
      await p.openLink({ caller: KID, url: `https://youtu.be/${videoId(1)}` }),
      await p.getChannel({ caller: KID, channelId: channelId(1) }),
      await p.getVideo({ caller: KID, videoId: videoId(1) }),
      await p.follow({ caller: KID, channelId: channelId(1) }),
      await p.unfollow({ caller: KID, channelId: channelId(1) }),
      await p.listFollowed({ caller: KID }),
      await p.getFeed({ caller: KID }),
      await p.listSubscriptions({ caller: KID }),
    ]
    for (const refusal of refusals)
      expect(refusal).toMatchObject({ ok: false, reason: 'age-limit' })
    expect(await p.startSignIn({ caller: KID })).toEqual({ mode: 'refused', reason: 'age-limit' })
    expect(rig.google.calls).toEqual([])
    expect(await rig.real.db.count(YT_FOLLOWS)).toBe(0)
    expect(rig.logger.lines.some((line) => line.message.includes('age limit'))).toBe(true)
  })

  it('keeps API data at most 30 days', async () => {
    await provider().search({ caller: ANN, query: 'bread' })
    expect(await rig.real.db.count(YT_CACHE)).toBeGreaterThan(0)
    rig.state.now += API_DATA_MAX_AGE_MS + HOUR
    rig.google.down = true
    // Past 30 days what is held is not served any more, even when Google cannot be reached.
    expect(await provider().search({ caller: ANN, query: 'bread' })).toMatchObject({
      ok: false,
      reason: 'unreachable',
    })
    await rig.youtube.schedule.run()
    expect(await rig.real.db.count(YT_CACHE)).toBe(0)
  })

  it('gives a person who joins another person’s read their own read when the other’s share is used up', async () => {
    const shares = new PersonShares(
      rig.real.db,
      () => rig.state.now,
      () => undefined,
    )
    for (let i = 0; i < PERSON_SEARCHES_PER_DAY; i += 1) await shares.reserve('ann', 'searches')
    // Both ask at once: Bea's question joins the one Ann's asking opened.
    const [ann, bea] = await Promise.all([
      provider().search({ caller: ANN, query: 'bread' }),
      provider().search({ caller: BEA, query: 'bread' }),
    ])
    expect(ann).toMatchObject({ ok: false, reason: 'share-finished' })
    expect(bea).toMatchObject({ ok: true })
    expect(rig.google.count('search')).toBe(1)
  })
})

describe('the Pacific day', () => {
  it('turns at midnight in Los Angeles, winter and summer', () => {
    // 1 Jan 2027 10:00 PST → midnight is 08:00 UTC on the 2nd.
    expect(pacificDay(START)).toBe('2027-01-01')
    expect(nextPacificMidnight(START)).toBe(Date.UTC(2027, 0, 2, 8, 0, 0))
    // 1 Jul 2027 23:30 PDT (06:30 UTC on the 2nd) → midnight is 07:00 UTC.
    const summer = Date.UTC(2027, 6, 2, 6, 30, 0)
    expect(pacificDay(summer)).toBe('2027-07-01')
    expect(nextPacificMidnight(summer)).toBe(Date.UTC(2027, 6, 2, 7, 0, 0))
    // The night the clocks go forward (14 Mar 2027) the day is 23 hours long.
    const springForward = Date.UTC(2027, 2, 14, 9, 0, 0)
    expect(nextPacificMidnight(springForward)).toBe(Date.UTC(2027, 2, 15, 7, 0, 0))
  })
})
