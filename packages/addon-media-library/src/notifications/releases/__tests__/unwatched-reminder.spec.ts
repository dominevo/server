/** What a person left waiting, told to them alone, a few titles a week and each one once a month. */
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN, type ReleaseWorld, releaseWorld } from './release-world.js'

const DAY = 24 * 60 * MIN
/** Friday 12 June 2026, 19:00: the default hour. */
const F0 = new Date(2026, 5, 12, 19).getTime()
const ago = (days: number) => F0 - days * DAY
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
  w.now = F0 - DAY
  await w.save('unwatched', 'ann')
})
afterEach(() => w.close())

const friday = (weeks = 0) => w.tickAt(F0 + weeks * 7 * DAY + MIN)
const titles = () => w.raised.map((r) => r.title)

describe('the reminder', () => {
  beforeEach(() => w.files('North Harbour', 1, ['1x1', '1x2', '1x3', '2x1'], ago(90)))

  it('is kept in front only as long as its rule says (planning#1636)', async () => {
    await w.watch('ann', 'North Harbour:1x1', ago(20))
    await friday()
    expect(w.raised.map((r) => r.keepInFront)).toEqual([undefined])
    await w.files('The Paper Lantern', 2, null, ago(60))
    await w.watch('ann', 'The Paper Lantern', ago(30), false)
    await w.save('unwatched', 'ann', { delivery: { keepInFrontMin: 1 } })
    await friday(1)
    expect(w.raised.map((r) => r.keepInFront)).toEqual([undefined, { minutes: 1 }])
  })

  it('says where the person stopped and how much is ready', async () => {
    await w.files('The Paper Lantern', 2, null, ago(60))
    await w.watch('ann', 'North Harbour:1x1', ago(20))
    await w.watch('ann', 'The Paper Lantern', ago(30), false)
    await friday()
    await w.tickAt(F0 + 2 * MIN)
    expect(w.raised).toHaveLength(1)
    const [sent] = w.raised
    expect(NotificationRaiseInputSchema.safeParse(sent).error).toBeUndefined()
    expect(sent).toMatchObject({
      title: 'Waiting for you: North Harbour and The Paper Lantern',
      body: 'North Harbour · Season 1 · episode 2 · 3 episodes ready\nThe Paper Lantern · Movie',
      translations: {
        it: {
          title: 'Ti aspettano: North Harbour e The Paper Lantern',
          body: 'North Harbour · Stagione 1 · episodio 2 · 3 episodi pronti\nThe Paper Lantern · Film',
        },
      },
      recipients: [{ kind: 'target', targetId: 'ann-phone' }],
      subject: { ids: ['North Harbour', 'The Paper Lantern'] },
    })
  })

  it.each([
    ['7', 6, 0],
    ['7', 8, 1],
    ['14', 13, 0],
    ['14', 15, 1],
    ['30', 29, 0],
    ['30', 31, 1],
  ])('waits the %s days the person chose: %i days, %i message', async (idleDays, days, sent) => {
    await w.save('unwatched', 'ann', { idleDays })
    await w.watch('ann', 'North Harbour:1x1', ago(days))
    await friday()
    expect(w.raised).toHaveLength(sent)
  })

  it('an episode that arrived this week does not wait since the last one was watched', async () => {
    for (const n of ['1x1', '1x2', '1x3', '2x1'])
      await w.watch('ann', `North Harbour:${n}`, ago(60))
    await friday()
    expect(w.raised).toEqual([])
    await w.files('North Harbour', 1, ['2x2'], F0 + 5 * DAY)
    await friday(1)
    expect(w.raised).toEqual([])
    await friday(3)
    expect(titles()).toEqual(['Waiting for you: North Harbour'])
  })

  it('a file dated later than now does not keep a title from waiting', async () => {
    await w.files('The Paper Lantern', 2, null, F0 + 300 * DAY, ago(90))
    await w.watch('ann', 'The Paper Lantern', ago(20), false)
    await friday()
    expect(titles()).toEqual(['Waiting for you: The Paper Lantern'])
  })

  it('a device whose clock is ahead does not keep a title from waiting', async () => {
    await w.watch('ann', 'North Harbour:1x1', ago(20), true, F0 + 300 * DAY)
    await friday()
    expect(titles()).toEqual(['Waiting for you: North Harbour'])
  })

  it('a title that was listed long before its file came waits since the file', async () => {
    await w.answers(2, 'The Paper Lantern', '2026-05-01')
    await w.files('The Paper Lantern', 2, null, ago(3), ago(90))
    await friday()
    expect(w.raised).toEqual([])
    await friday(2)
    expect(titles()).toEqual(['Waiting for you: The Paper Lantern'])
  })

  it('an episode watched in another copy of the series is watched', async () => {
    await w.files('Harbour Copy', 1, ['1x1', '1x2', '1x3', '2x1'], ago(90))
    await w.watch('ann', 'North Harbour:1x1', ago(40))
    await w.watch('ann', 'Harbour Copy:1x2', ago(30))
    await friday()
    expect(w.raised[0]?.body).toContain('Season 1 · episode 3 · 2 episodes ready')
    expect(w.raised[0]?.subject?.ids).toHaveLength(1)
  })

  it('a followed title counts before it is started, from the season that is wanted', async () => {
    await w.answers(1, 'North Harbour', { '1x1': '2020-01-01' }, { fromSeason: 2 })
    await friday()
    expect(w.raised[0]?.body).toContain('Season 2 · episode 1 · 1 episode ready')
  })
})

describe('never a flood', () => {
  const many = async (count: number) => {
    for (let n = 1; n <= count; n += 1) {
      await w.files(`Film ${String(n)}`, n, null, ago(90))
      await w.watch('ann', `Film ${String(n)}`, ago(20 + n), false)
    }
  }

  it('names five at most, then the others, and each one again only after a month', async () => {
    await many(7)
    await friday()
    expect(w.raised[0]?.title).toBe('Waiting for you: 5 titles')
    expect(w.raised[0]?.body.split('\n')).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Film ${String(n)} · Movie`),
    )
    await friday(1)
    expect(w.raised[1]?.body).toBe('Film 6 · Movie\nFilm 7 · Movie')
    await friday(2)
    await friday(4)
    expect(w.raised).toHaveLength(2)
    expect(w.said('reminded of these titles this month')).toBe(2)
    await friday(5)
    expect(w.raised[2]?.body.split('\n')).toHaveLength(5)
  })

  it('a title counts as told once a phone took it, and a retry names the same ones', async () => {
    await many(1)
    await w.save('unwatched', 'ann', { targetIds: ['ann-phone', 'ann-tablet'] })
    w.phones = [
      { id: 'ann-phone', owner: 'ann' },
      { id: 'ann-tablet', owner: 'ann' },
    ]
    w.answer = ({ recipients }) =>
      JSON.stringify(recipients).includes('tablet')
        ? { recipient: 0, status: 'failed', error: 'busy' }
        : { recipient: 0, status: 'queued', deliveryId: 'd' }
    await friday()
    w.answer = () => ({ recipient: 0, status: 'queued', deliveryId: 'd' })
    await w.tickAt(F0 + 10 * MIN)
    expect(titles()).toEqual(Array.from({ length: 3 }, () => 'Waiting for you: Film 1'))
  })

  it('a message nobody took is not "told"', async () => {
    await many(1)
    w.answer = () => ({ recipient: 0, status: 'refused', reason: 'target-disabled' })
    await friday()
    w.answer = () => ({ recipient: 0, status: 'queued', deliveryId: 'd' })
    await friday(1)
    expect(w.raised).toHaveLength(2)
  })
})

describe('what is left out', () => {
  beforeEach(async () => {
    await w.files('North Harbour', 1, ['1x1', '1x2'], ago(90))
    await w.watch('ann', 'North Harbour:1x1', ago(20))
  })

  it('what the person took out of "Continue watching", until they watch it again', async () => {
    await w.store.dismissContinue('ann', 'North Harbour')
    await friday()
    expect(w.raised).toEqual([])
    await w.watch('ann', 'North Harbour:1x1', F0 + DAY)
    await friday(3)
    expect(w.raised).toHaveLength(1)
  })

  it('what they are never told about', async () => {
    await w.answers(1, 'North Harbour', { '1x1': '2020-01-01' })
    const { source } = w.made()
    const kinds = JSON.stringify(await source.listKinds({ ownerUserId: 'ann' }))
    const token = /"value":"([^"]+)","label":"North Harbour/.exec(kinds)?.[1] ?? ''
    await source.saveRule({
      kindId: 'ready',
      id: 'me:ann',
      ownerUserId: 'ann',
      name: '',
      enabled: false,
      config: { exceptTitles: [token] },
    })
    await friday()
    expect(w.raised).toEqual([])
  })

  it('what is hidden from them, in one copy or in all', async () => {
    await w.files('Harbour Copy', 1, ['1x1'], ago(90))
    w.hidden = { ann: ['Harbour Copy'] }
    await friday()
    expect(w.raised).toEqual([])
    expect(JSON.stringify(w.log.lines)).not.toContain('Harbour')
  })

  it('progress that cannot be read is not "nothing": the message stays owed', async () => {
    w.beforeProgress = () => {
      throw new Error('the store is down')
    }
    await friday()
    expect(w.raised).toEqual([])
    expect(w.said('no title waits')).toBe(0)
    w.beforeProgress = () => undefined
    await w.tickAt(F0 + 10 * MIN)
    expect(w.raised).toHaveLength(1)
  })
})

describe('whose it is', () => {
  beforeEach(async () => {
    await w.files('North Harbour', 1, ['1x1', '1x2'], ago(90))
    await w.watch('ann', 'North Harbour:1x1', ago(20))
  })

  it('what one person watches makes no message for another', async () => {
    await w.save('unwatched', 'ben')
    await friday()
    expect(w.raised.map((r) => r.recipients)).toEqual([[{ kind: 'target', targetId: 'ann-phone' }]])
  })

  it('and never reaches the phone of another, not even when an administrator names it', async () => {
    await w.save('unwatched', 'ann', { targetIds: ['ben-phone'] })
    await friday()
    expect(w.raised).toEqual([])
    expect(w.said('not-allowed')).toBe(1)
  })

  it('a phone that is gone from the second read of the phones is not one that belongs to nobody', async () => {
    await w.save('unwatched', 'ann', { targetIds: ['ben-phone'] })
    const { phones } = w
    const perRead = 3
    let reads = 0
    w.beforePhones = () => {
      reads += 1
      w.phones = reads > perRead ? [] : phones
    }
    await friday()
    expect(reads).toBeGreaterThan(perRead)
    w.beforePhones = () => undefined
    w.phones = phones
    expect(w.raised).toEqual([])
    expect(w.said('it stays owed')).toBe(1)
    await w.tickAt(F0 + 10 * MIN)
    expect(w.raised).toEqual([])
    expect(w.said('not-allowed')).toBe(1)
  })

  it('reads the files of all the titles at once', async () => {
    await w.files('The Paper Lantern', 2, null, ago(60))
    await w.watch('ann', 'The Paper Lantern', ago(30), false)
    const files = vi.spyOn(w.store, 'queryFiles')
    await friday()
    expect(w.raised[0]?.subject?.ids).toHaveLength(2)
    expect(files).toHaveBeenCalledTimes(1)
  })

  it('a phone that belongs to nobody gets it when the person chose it', async () => {
    w.phones = [{ id: 'hall-tablet' }]
    await w.save('unwatched', 'ann', { targetIds: ['hall-tablet'] })
    await friday()
    expect(w.raised).toHaveLength(1)
  })

  it('what they were reminded of goes with the person', async () => {
    await friday()
    const { source } = w.made()
    await source.removeUser({ userId: 'ann' })
    w.now = F0 + DAY
    await w.save('unwatched', 'ann')
    await friday(1)
    expect(w.raised).toHaveLength(2)
  })
})
