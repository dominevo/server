import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_FOLLOWS_PER_PERSON } from '../youtube/follows.js'
import { YT_FOLLOWS } from '../youtube/rows.js'
import {
  CHANNELS_PER_RUN,
  READS_KEPT_FOR_PEOPLE,
  refusedChannelWaitMs,
  REFUSED_CHANNEL_MAX_WAIT_MS,
  SCHEDULE_EVERY_MS,
} from '../youtube/schedule.js'
import { keyIdOf, READS_PER_DAY } from '../youtube/quota.js'
import { YT_QUOTA } from '../youtube/rows.js'
import { channelId, videoId } from './youtube-fake.js'
import { ANN, BEA, KID, START, TEST_KEY, youtubeRig, type YoutubeRig } from './youtube-rig.js'

describe('YouTube in Media: followed channels and the scheduled read', () => {
  let rig: YoutubeRig
  beforeEach(async () => {
    rig = await youtubeRig()
  })
  afterEach(() => rig.close())

  const provider = () => rig.youtube.provider
  const readsUsed = async (): Promise<number> => {
    const status = await provider().getOverview({ caller: ANN })
    if (!status.ok) throw new Error(status.reason)
    return status.quota.reads.used
  }

  it('keeps follows per person, taken from the caller', async () => {
    rig.google.addChannel(1, [rig.google.video(1, 1)])
    rig.google.addChannel(2, [rig.google.video(2, 2)])
    expect(await provider().follow({ caller: ANN, channelId: channelId(1) })).toEqual({
      ok: true,
      followed: true,
    })
    await provider().follow({ caller: BEA, channelId: channelId(2) })
    const ann = await provider().listFollowed({ caller: ANN })
    const bea = await provider().listFollowed({ caller: BEA })
    if (!ann.ok || !bea.ok) throw new Error('refused')
    expect(ann.channels.map((channel) => channel.channelId)).toEqual([channelId(1)])
    expect(bea.channels.map((channel) => channel.channelId)).toEqual([channelId(2)])
    expect(ann.channels[0]).toMatchObject({ title: 'Channel 1', followed: true, liveNow: false })
    await provider().unfollow({ caller: ANN, channelId: channelId(1) })
    expect(await provider().listFollowed({ caller: ANN })).toMatchObject({ ok: true, channels: [] })
    expect(await rig.real.db.count(YT_FOLLOWS)).toBe(1)
  })

  it('refuses a channel that does not exist and a person at the limit', async () => {
    expect(await provider().follow({ caller: ANN, channelId: channelId(404) })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
    await rig.real.db.upsertMany(
      YT_FOLLOWS,
      ['userId', 'channelId'],
      Array.from({ length: MAX_FOLLOWS_PER_PERSON }, (_, n) => ({
        userId: 'ann',
        channelId: channelId(1000 + n),
        followedAt: START,
      })),
    )
    rig.google.addChannel(1)
    expect(await provider().follow({ caller: ANN, channelId: channelId(1) })).toEqual({
      ok: false,
      reason: 'too-many',
      limit: MAX_FOLLOWS_PER_PERSON,
    })
  })

  it('shows new videos and who is live now, and opening the feed costs nothing', async () => {
    rig.google.addChannel(1, [rig.google.video(12, 1), rig.google.video(11, 1)])
    rig.google.addChannel(2, [rig.google.video(21, 2)])
    await provider().follow({ caller: ANN, channelId: channelId(1) })
    await provider().follow({ caller: ANN, channelId: channelId(2) })
    // A new upload and a stream that started since.
    rig.google.addChannel(2, [
      rig.google.video(23, 2, { live: 'live', viewers: 40 }),
      rig.google.video(22, 2),
      rig.google.video(21, 2),
    ])
    rig.state.now += SCHEDULE_EVERY_MS
    expect(await rig.youtube.schedule.run()).toMatchObject({ ran: true, channels: 2 })
    const calls = rig.google.calls.length
    const feed = await provider().getFeed({ caller: ANN })
    if (!feed.ok) throw new Error(feed.reason)
    expect(feed.liveNow.map((video) => video.videoId)).toEqual([videoId(23)])
    expect(feed.videos.map((video) => video.videoId)).toEqual([
      videoId(22),
      videoId(21),
      videoId(12),
      videoId(11),
    ])
    expect(feed.readAt).toBe(rig.state.now)
    const list = await provider().listFollowed({ caller: ANN })
    if (!list.ok) throw new Error(list.reason)
    expect(list.channels[0]).toMatchObject({ channelId: channelId(2), liveNow: true })
    expect(rig.google.calls.length).toBe(calls)
    // Another person's feed holds nothing of it.
    expect(await provider().getFeed({ caller: BEA })).toMatchObject({ liveNow: [], videos: [] })
  })

  it('reads 30 followed channels for about 31 units an hour, with the cheap calls and no search', async () => {
    for (let n = 1; n <= 30; n += 1) {
      rig.google.addChannel(n, [rig.google.video(n * 10, n)])
      await rig.real.db.upsertMany(
        YT_FOLLOWS,
        ['userId', 'channelId'],
        [{ userId: 'ann', channelId: channelId(n), followedAt: START }],
      )
    }
    await rig.youtube.schedule.run()
    // First run: the channels once (1 call for 30), their uploads (30), the videos (1 call for 30).
    expect(rig.google.count('channels')).toBe(1)
    expect(rig.google.count('playlistItems')).toBe(30)
    expect(rig.google.count('videos')).toBe(1)
    expect(await readsUsed()).toBe(32)
    // The next hour nothing is new: only the uploads lists are read.
    rig.state.now += SCHEDULE_EVERY_MS
    await rig.youtube.schedule.run()
    expect(rig.google.count('playlistItems')).toBe(60)
    expect(rig.google.count('videos')).toBe(1)
    expect(rig.google.count('channels')).toBe(1)
    expect(await readsUsed()).toBe(62)
    expect(rig.google.count('search')).toBe(0)
  })

  it('reads at most a bounded number of channels a run, the longest unread first', async () => {
    const total = CHANNELS_PER_RUN + 5
    const rows = []
    for (let n = 1; n <= total; n += 1) {
      rig.google.addChannel(n, [rig.google.video(n, n)])
      rows.push({ userId: 'ann', channelId: channelId(n), followedAt: START })
    }
    await rig.real.db.upsertMany(YT_FOLLOWS, ['userId', 'channelId'], rows)
    expect(await rig.youtube.schedule.run()).toMatchObject({
      channels: CHANNELS_PER_RUN,
      followed: total,
    })
    expect(rig.google.count('playlistItems')).toBe(CHANNELS_PER_RUN)
    rig.state.now += SCHEDULE_EVERY_MS
    await rig.youtube.schedule.run()
    // The five left out the first time were read in the second run.
    const read = new Set(
      rig.google.calls
        .filter((call) => call.resource === 'playlistItems')
        .map((call) => call.query['playlistId']),
    )
    expect(read.size).toBe(total)
  })

  it('leaves the last reads of the day to people', async () => {
    rig.google.addChannel(1, [rig.google.video(1, 1)])
    await provider().follow({ caller: ANN, channelId: channelId(1) })
    await rig.real.db.upsertMany(
      YT_QUOTA,
      ['keyId', 'day'],
      [
        {
          keyId: keyIdOf(TEST_KEY),
          day: '2027-01-01',
          searches: 0,
          reads: READS_PER_DAY - READS_KEPT_FOR_PEOPLE + 1,
          searchesRefused: false,
          readsRefused: false,
        },
      ],
    )
    const calls = rig.google.calls.length
    expect(await rig.youtube.schedule.run()).toMatchObject({
      ran: false,
      reason: 'reads-kept-for-people',
    })
    expect(rig.google.calls.length).toBe(calls)
    expect(rig.logger.lines.some((line) => line.message === 'youtube scheduled read skipped')).toBe(
      true,
    )
  })

  const followAll = async (count: number): Promise<void> => {
    const rows = []
    for (let n = 1; n <= count; n += 1) {
      rig.google.addChannel(n, [rig.google.video(n * 10, n)])
      rows.push({ userId: 'ann', channelId: channelId(n), followedAt: START })
    }
    await rig.real.db.upsertMany(YT_FOLLOWS, ['userId', 'channelId'], rows)
  }
  const uploadsReadOf = (n: number): number =>
    rig.google.calls.filter(
      (call) =>
        call.resource === 'playlistItems' &&
        call.query['playlistId'] === `UU${channelId(n).slice(2)}`,
    ).length

  it('never takes a read of the day that is kept for people, in the middle of a run either', async () => {
    await followAll(10)
    // Four reads above the reserve: the channels (1) and three uploads lists, then it stops.
    await rig.real.db.upsertMany(
      YT_QUOTA,
      ['keyId', 'day'],
      [
        {
          keyId: keyIdOf(TEST_KEY),
          day: '2027-01-01',
          searches: 0,
          reads: READS_PER_DAY - READS_KEPT_FOR_PEOPLE - 4,
          searchesRefused: false,
          readsRefused: false,
        },
      ],
    )
    expect(await rig.youtube.schedule.run()).toMatchObject({ ran: true, channels: 3 })
    expect(rig.google.count('playlistItems')).toBe(3)
    expect(await readsUsed()).toBe(READS_PER_DAY - READS_KEPT_FOR_PEOPLE)
    // What is kept is people's: a person reads on.
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(70) })).toMatchObject({
      ok: true,
    })
  })

  it('reads the other channels when one cannot be read, and the refused one less and less often', async () => {
    await followAll(3)
    rig.google.closedUploads.add(channelId(1))
    expect(await rig.youtube.schedule.run()).toMatchObject({
      ran: true,
      channels: 2,
      refused: 1,
      waiting: 0,
    })
    expect([uploadsReadOf(1), uploadsReadOf(2), uploadsReadOf(3)]).toEqual([1, 1, 1])
    const feed = await provider().getFeed({ caller: ANN })
    if (!feed.ok) throw new Error(feed.reason)
    expect(feed.videos.map((video) => video.videoId).sort()).toEqual([videoId(20), videoId(30)])
    // An hour later it is tried again, refused again, and now waits two hours.
    rig.state.now += SCHEDULE_EVERY_MS
    expect(await rig.youtube.schedule.run()).toMatchObject({ channels: 2, refused: 1 })
    expect(uploadsReadOf(1)).toBe(2)
    rig.state.now += SCHEDULE_EVERY_MS
    expect(await rig.youtube.schedule.run()).toMatchObject({ channels: 2, refused: 0, waiting: 1 })
    expect([uploadsReadOf(1), uploadsReadOf(2)]).toEqual([2, 3])
    // Once it answers again it is read every hour as before.
    rig.google.closedUploads.clear()
    rig.state.now += SCHEDULE_EVERY_MS
    expect(await rig.youtube.schedule.run()).toMatchObject({ channels: 3, refused: 0, waiting: 0 })
    rig.state.now += SCHEDULE_EVERY_MS
    expect(await rig.youtube.schedule.run()).toMatchObject({ channels: 3, waiting: 0 })
    expect(uploadsReadOf(1)).toBe(4)
    expect(refusedChannelWaitMs(1)).toBe(SCHEDULE_EVERY_MS)
    expect(refusedChannelWaitMs(3)).toBe(4 * SCHEDULE_EVERY_MS)
    expect(refusedChannelWaitMs(40)).toBe(REFUSED_CHANNEL_MAX_WAIT_MS)
  })

  it('reads the other channels when one no longer exists, and does not ask for that one every hour', async () => {
    await followAll(3)
    rig.google.channels.delete(channelId(2))
    expect(await rig.youtube.schedule.run()).toMatchObject({ channels: 2, refused: 1 })
    expect(rig.google.count('channels')).toBe(1)
    rig.state.now += 2 * SCHEDULE_EVERY_MS
    expect(await rig.youtube.schedule.run()).toMatchObject({ channels: 2 })
    // The two that exist are held for a day; the missing one is remembered as missing.
    expect(rig.google.count('channels')).toBe(1)
  })

  it('does not read the Google account of a person who may no longer use YouTube', async () => {
    rig.google.addChannel(1, [rig.google.video(10, 1)])
    rig.google.subscriptions = [channelId(1)]
    for (const caller of [ANN, KID]) {
      const started = await provider().startSignIn({ caller })
      if (started.mode !== 'code') throw new Error(started.mode)
      rig.google.deviceApproved = 'approved'
      rig.state.now += 5000
      await provider().getSignIn({ caller, attemptId: started.attemptId })
    }
    await provider().follow({ caller: ANN, channelId: channelId(1) })
    rig.state.limits.set('kid', 12)
    const kidsToken = rig.state.accounts.find((account) => account.userId === 'kid')?.accessToken
    expect(kidsToken).toBeDefined()
    expect(await rig.youtube.schedule.run()).toMatchObject({ ran: true, accountsSkipped: 1 })
    const readWith = rig.google.calls
      .filter((call) => call.resource === 'subscriptions')
      .map((call) => call.headers['authorization'])
    expect(readWith).toHaveLength(1)
    expect(readWith).not.toContain(`Bearer ${kidsToken ?? ''}`)
    // The limit is lifted: the next run reads it again.
    rig.state.limits.delete('kid')
    rig.state.now += SCHEDULE_EVERY_MS + 1000
    expect(await rig.youtube.schedule.run()).toMatchObject({ accountsSkipped: 0 })
    expect(rig.google.count('subscriptions')).toBe(3)
  })

  it('removes what a removed person left only when two answered reads agree', async () => {
    rig.google.addChannel(1, [rig.google.video(1, 1)])
    await provider().follow({ caller: ANN, channelId: channelId(1) })
    await provider().follow({ caller: BEA, channelId: channelId(1) })
    // A list that cannot be read removes nobody, however often.
    rig.state.people = new Error('directory down')
    await rig.youtube.schedule.run()
    await rig.youtube.schedule.run()
    expect(await rig.real.db.count(YT_FOLLOWS)).toBe(2)
    // Absent once: kept. Back again: forgotten that she was absent.
    rig.state.people = ['bea', 'root']
    expect((await rig.youtube.schedule.run()).removedPeople).toEqual([])
    rig.state.people = ['ann', 'bea', 'root']
    await rig.youtube.schedule.run()
    rig.state.people = ['bea', 'root']
    expect((await rig.youtube.schedule.run()).removedPeople).toEqual([])
    expect(await rig.real.db.count(YT_FOLLOWS)).toBe(2)
    // Absent twice in a row: her follows go, Bea's stay.
    expect((await rig.youtube.schedule.run()).removedPeople).toEqual(['ann'])
    const left = await rig.real.db.query(YT_FOLLOWS)
    expect(left.map((row) => row['userId'])).toEqual(['bea'])
  })
})
