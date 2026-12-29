/** What of a chat is written on the phone, and what is made of a file that is read. */
import { describe, expect, it } from 'vitest'
import { type CardState, EMPTY_CHAT, type Exchange, reduceChat } from '../../chat-model.js'
import type { HomeProposal } from '../../home-looks.js'
import {
  type PastChat,
  pastExchange,
  photosNamedIn,
  readChat,
  titleOf,
  whoAnswered,
  writeChat,
} from '../chat-format.js'
import { CHANGE, done, live, look, said, T0 } from './fixtures.js'

const chat = (exchanges: PastChat['exchanges']): PastChat => ({
  title: 'Pane',
  createdAt: T0,
  updatedAt: T0 + 5,
  model: null,
  conversation: null,
  exchanges,
})
const again = (exchange: Exchange) => {
  const read = readChat(writeChat(chat([pastExchange(exchange)])))
  if (!read.ok) throw new Error(read.why)
  return read.chat.exchanges[0]
}
const reach = 'hub-local'
const PROPOSED: HomeProposal = {
  kind: 'change',
  token: 'secret-token',
  expiresInMs: 120_000,
  change: CHANGE,
}
const carded = (card: CardState | undefined): Exchange =>
  live('spegni', {
    looks: [look({ proposal: PROPOSED })],
    cards: card === undefined ? {} : { 'secret-token': card },
  })

describe('the title', () => {
  it('is the first message on one line, 80 characters at most, no half letter', () => {
    expect(titleOf('  Come preparo\n il   pane? ')).toBe('Come preparo il pane?')
    expect(Array.from(titleOf('🍞'.repeat(100)))).toHaveLength(80)
  })
})

describe('the photos of a message', () => {
  const PHOTOS = [
    { id: 'p/1', width: 4, height: 3 },
    { id: 'p/2', width: 3, height: 4 },
  ]
  it('are there again, by their id and size; without any the file is as before photos', () => {
    expect(again(live('Che cosa sono?', { photos: PHOTOS }))?.photos).toEqual(PHOTOS)
    expect(again(live('Pane?'))?.photos).toEqual([])
    expect(writeChat(chat([said('Pane?')]))).not.toContain('photos')
  })
  it('one that cannot be read does not take the chat with it', () => {
    const text = writeChat(chat([{ ...said('Pane?'), photos: PHOTOS }]))
    const read = readChat(text.replace('"width":4', '"width":0'))
    expect(read.ok && read.chat.exchanges[0]).toMatchObject({ question: 'Pane?', photos: [] })
  })
  it('are found also in a file that is cut or of a later version, and never in what was written', () => {
    const words = '"photos":[{"id":"no"}]'
    const text = writeChat(chat([{ ...said(words), photos: PHOTOS }]))
    expect(photosNamedIn(text.slice(0, -20))).toEqual(['p/1', 'p/2'])
    expect(photosNamedIn(text.replace('"v":1', '"v":9'))).toEqual(['p/1', 'p/2'])
    expect(photosNamedIn(writeChat(chat([said(words)])))).toEqual([])
  })
})

describe('written and read again', () => {
  it.each([
    ['an answer', done()],
    ['stopped', { kind: 'stopped' } as const],
    [
      'the limit of a day',
      {
        kind: 'failed',
        failure: { status: 'limit-reached', retryAfterMs: 9 },
        limit: { kind: 'day', passesAt: 1, startsAgainAt: 2 },
      } as const,
    ],
    [
      'a photo that could not be read',
      {
        kind: 'failed',
        failure: { status: 'error' },
        limit: null,
        photo: { n: 2, count: 3, last: false },
      } as const,
    ],
    [
      'the hub lost',
      {
        kind: 'failed',
        failure: { status: 'unavailable', reason: 'hub-unreachable' },
        limit: null,
      } as const,
    ],
    [
      'a model on its way',
      {
        kind: 'failed',
        failure: { status: 'unavailable', reason: 'model-preparing' },
        limit: null,
      } as const,
    ],
  ])('%s is the same', (_name, end) => {
    const kept = chat([said('ciao', '**Ciao**', end), said('e poi?', '')])
    expect(readChat(writeChat(kept))).toEqual({ ok: true, chat: kept })
  })

  it('keeps the model a chat was given, which nothing chooses yet', () => {
    const kept = { ...chat([said('ciao')]), model: { id: 'opaque', label: 'Leggero' } }
    expect(readChat(writeChat(kept))).toEqual({ ok: true, chat: kept })
  })

  it('the results of the home are those of then, without a switch', () => {
    const row = { deviceId: 7, name: 'Lampada', room: null, kind: 'light', state: 'on' }
    const devices = {
      type: 'devices' as const,
      rows: [{ ...row, reading: { value: 60, unit: '%' }, control: true }],
    }
    expect(again(live('luci', { looks: [look({ block: devices })] }))?.looks[0]?.block).toEqual({
      type: 'devices',
      rows: [{ ...row, reading: { value: 60, unit: '%' }, control: false }],
    })
  })

  it('a camera is its id and the day and time of the picture', () => {
    const camera = { deviceId: 7, name: 'Giardino', picture: 'now' as const, why: null }
    const looks = [
      look({ block: { type: 'pictures', cameras: [{ ...camera, takenAt: '21:14' }] } }),
    ]
    const kept = again(live('giardino', { looks }))
    const past = { type: 'past-pictures', cameras: [{ ...camera, takenAt: '2026-12-28 21:14' }] }
    expect(kept?.looks[0]?.block).toEqual(past)
    // Opened, gone on with and saved again: still that day.
    expect(kept === undefined ? null : again({ ...live(''), ...kept })?.looks[0]?.block).toEqual(
      past,
    )
  })

  it('a picture of an answer asked again is of the day it was asked again', () => {
    const nextDay = new Date(2026, 11, 29, 9, 0).getTime()
    const ask = reduceChat({ ...EMPTY_CHAT, draft: 'giardino' }, { type: 'sent', now: T0, reach })
    const again = reduceChat(reduceChat(ask, { type: 'stopped' }), {
      type: 'redone',
      now: nextDay,
      reach,
    })
    const camera = { deviceId: 7, name: 'Giardino', picture: 'now' as const, why: null }
    const cameras = [{ ...camera, takenAt: '08:59' }]
    const { exchanges } = reduceChat(again, {
      type: 'looked',
      runId: again.run?.id ?? 0,
      now: nextDay,
      looks: [look({ block: { type: 'pictures', cameras } })],
    })
    expect(exchanges.map((one) => pastExchange(one).looks[0]?.block)).toEqual([
      { type: 'past-pictures', cameras: [{ ...camera, takenAt: '2026-12-29 08:59' }] },
    ])
  })

  it('an answer half written is a stopped one, and what was still being looked at is left out', () => {
    const half = live('ciao', {
      answer: { phase: 'writing', parts: [{ kind: 'markup', text: 'Cia' }] },
      looks: [look({ state: 'looking' })],
    })
    expect(again(half)).toMatchObject({
      answer: { phase: 'ended', parts: [{ text: 'Cia' }], end: { kind: 'stopped' } },
      looks: [],
    })
  })
})

describe('a proposed change', () => {
  const ended = { end: 'done', atMs: 5, failed: [] } as const
  const unknown = { result: { end: 'gone', atMs: null, failed: [] }, maybe: true }
  const waiting = { kind: 'waiting', until: 9, unheard: false } as const
  it.each<[string, CardState | undefined, unknown]>([
    ['never answered', waiting, null],
    ['done', { kind: 'ended', result: ended, maybe: false }, { result: ended, maybe: false }],
    ['a yes on its way', { kind: 'answering', confirm: true, before: waiting }, unknown],
    ['a no on its way', { kind: 'answering', confirm: false, before: waiting }, null],
    ['a yes not heard', { ...waiting, unheard: true }, unknown],
    ['without a card', undefined, null],
  ])('%s: past, and no token is written', (_name, card, ending) => {
    const text = writeChat(chat([pastExchange(carded(card))]))
    expect(text).not.toContain('secret-token')
    expect(text).not.toContain('token')
    const kept = again(carded(card))
    expect(kept?.looks[0]?.proposal).toEqual({ kind: 'past', change: CHANGE, ending })
    expect(kept === undefined ? null : again({ ...live(''), ...kept })).toEqual(kept)
  })

  it('a file made by hand with a token is no proposal either', () => {
    const forged = JSON.stringify({
      ...JSON.parse(writeChat(chat([said('ciao')]))),
      exchanges: [
        {
          question: 'ciao',
          askedAt: T0,
          parts: [],
          end: { kind: 'stopped' },
          looks: [{ ...look(), proposal: { token: 'x', expiresInMs: 1e9, change: CHANGE } }],
        },
      ],
    })
    const read = readChat(forged)
    expect(read.ok && read.chat.exchanges[0]?.looks[0]?.proposal).toEqual({
      kind: 'past',
      change: CHANGE,
      ending: null,
    })
  })
})

describe('a file that is no chat', () => {
  it.each([
    ['cut in the middle', writeChat(chat([said('ciao')])).slice(0, -9), 'damaged'],
    ['empty', '', 'damaged'],
    ['null', 'null', 'damaged'],
    ['no exchanges', writeChat(chat([])), 'damaged'],
    ['an answer of nobody', writeChat(chat([said('a')])).replace('hub-local', 'moon'), 'damaged'],
    ['of a later app', writeChat(chat([said('ciao')])).replace('"v":1', '"v":2'), 'other-version'],
  ])('%s', (_name, text, why) => {
    expect(readChat(text)).toEqual({ ok: false, why })
  })
})

it('who answered is who wrote the last answer', () => {
  const stopped = said('b', '', { kind: 'stopped' })
  expect(whoAnswered([said('a', 'x', done('device')), stopped])).toEqual({
    who: 'device',
    service: null,
  })
  expect(whoAnswered([stopped])).toBeNull()
})
