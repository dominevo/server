/**
 * A notification centre that does not check who may see a title gets none: nothing is raised, it is
 * asked again for a day, and what waits is told once when the check is there.
 */
import {
  type IScopedLogger,
  instanceApiOverTargets,
  type NotificationRaiseInput,
  NotificationRaiseInputSchema,
  type NotificationSendSupport,
} from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMediaNotifications } from '../index.js'
import { READY_GIVE_UP_MS } from '../ready-sender.js'
import { appeared, itemRow, MOVIE_ID, MOVIE_SUBJECT, recordsWorld } from './support.js'

const MIN = 60_000
const PHONE = {
  id: 'anna-phone',
  name: 'phone',
  kind: 'app',
  addonId: 'notifier',
  enabled: true,
  config: { ownerUserId: 'anna' },
}
const TITLE = 'Il faro'
const film = itemRow({ id: MOVIE_ID, kind: 'movie', title: TITLE, year: 2026, tmdbId: 20 })

let now: number
let support: () => Promise<NotificationSendSupport | undefined>
let asked: number
let judged: readonly (readonly string[])[]
let raised: NotificationRaiseInput[]
/** Every line with everything it carries. */
let logged: string[]
let made: ReturnType<typeof createMediaNotifications>

function fullLogger(): IScopedLogger {
  const write = (message: string, extras?: unknown): void =>
    void logged.push(JSON.stringify([message, extras]))
  const logger: IScopedLogger = {
    debug: write,
    info: write,
    warn: write,
    error: write,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const passes = async (count: number, every: number): Promise<void> => {
  for (let i = 0; i < count; i += 1) {
    now += every
    await made.sender.tick()
  }
}

async function setUp(): Promise<void> {
  now = 1_000_000
  asked = 0
  judged = []
  raised = []
  logged = []
  support = async () => ({ subject: true })
  const { records } = await recordsWorld()
  made = createMediaNotifications({
    records,
    store: {
      queryItems: async () => [film],
      queryAllItems: async () => [],
      progressOf: async () => [],
      continueRemovals: async () => new Map(),
      visible: async () => [],
      queryFiles: async () => [],
      titleRuleFor: async () => () => true,
      audienceOf: async (ids, userIds) => {
        judged = [ids, userIds]
        return { seen: userIds, unread: [], unknownIds: 0 }
      },
      accessVersion: () => '0',
    },
    follows: {
      followedSubject: async () => MOVIE_SUBJECT,
      listFollowed: async () => [],
      heldCalendar: async () => ({
        titles: () => [],
        releases: async () => [],
        missing: async () => [],
      }),
      datedFollows: async () => [],
      copiesOf: async () => [],
    },
    collections: { joined: async () => [] },
    health: {
      read: async () => ({
        problems: [],
        disks: [],
        unknown: [],
        titlesBlock: null,
        isScanHiccup: false,
      }),
    },
    loadPoster: async () => null,
    peerBytes: undefined,
    artifacts: {
      importTicket: { mutate: () => Promise.reject(new Error('unused')) },
      setOwned: { mutate: () => Promise.reject(new Error('unused')) },
    },
    targetsApi: {
      ...instanceApiOverTargets(() => [PHONE]),
      addons: { list: { query: async () => [] } },
    },
    people: {
      accounts: async () => [{ id: 'anna', isAdmin: true, disabled: false, scopes: [] }],
      features: () => Promise.reject(new Error('unused')),
    },
    notificationSend: {
      getSupport: {
        query: () => {
          asked += 1
          return support()
        },
      },
      raise: {
        mutate: async (input) => {
          raised.push(input)
          return { results: [{ recipient: 0, status: 'queued', deliveryId: 'd' }] }
        },
      },
    },
    titleSecret: async () => 'k',
    language: () => 'en',
    windowMin: () => 10,
    logger: fullLogger(),
    now: () => now,
  })
  await made.source.saveRule({
    kindId: 'ready',
    id: 'me:anna',
    ownerUserId: 'anna',
    name: '',
    enabled: true,
    config: { targetIds: ['anna-phone'] },
  })
  await made.note([appeared(film)])
}

beforeEach(setUp)

describe('a notification centre that checks the subject', () => {
  it('gets it at once; the library is asked who may read the picture', async () => {
    await passes(1, 1)
    expect(raised).toHaveLength(1)
    expect(judged).toEqual([[MOVIE_ID], ['anna']])
  })

  it('is given no key or id that says which title it is about, beside the library ids', async () => {
    await passes(1, 1)
    const [sent] = raised
    expect(sent?.occurrenceKey).toMatch(/^ready:v1:[0-9a-f-]{36}$/)
    const { title, body, translations, content, ...keys } = sent ?? {}
    expect(title).toBe(TITLE)
    expect(JSON.stringify(keys)).not.toMatch(/movie:|series:|tmdb|\b20\b/)
    // Nor one anybody can work out from the TMDB id: the same film, told by another hub.
    const [first] = raised
    await setUp()
    await passes(1, 1)
    expect(raised[0]?.occurrenceKey).not.toBe(first?.occurrenceKey)
  })
})

describe('a notification centre that does not check the subject', () => {
  it.each([
    ['says no', async () => ({ subject: false })],
    ['is too old to be asked', () => Promise.reject(new Error('no such method'))],
    ['answers nothing', async () => undefined],
  ])('%s: nothing leaves, and it is told once when the check is there', async (_name, answer) => {
    support = answer
    await passes(10, 5 * MIN)
    expect(raised).toEqual([])
    expect(asked).toBeGreaterThan(1)
    expect(logged.some((line) => line.includes('stays owed'))).toBe(true)
    expect(logged.filter((line) => line.includes(TITLE) || line.includes('movie:20'))).toEqual([])
    support = async () => ({ subject: true })
    await passes(5, 5 * MIN)
    expect(raised).toHaveLength(1)
    expect(raised[0]).toMatchObject({ title: TITLE, subject: { ids: [MOVIE_ID] } })
    expect(NotificationRaiseInputSchema.parse(raised[0])).toHaveProperty('subject')
  })

  it('is asked for a day at most, and not at every pass', async () => {
    support = async () => ({ subject: false })
    await passes(READY_GIVE_UP_MS / (15 * 1000) / 12, 12 * 15 * 1000)
    expect(asked).toBeLessThanOrEqual(READY_GIVE_UP_MS / (2 * MIN))
    await passes(1, 60 * MIN)
    const before = asked
    support = async () => ({ subject: true })
    await passes(20, 60 * MIN)
    expect(asked).toBe(before)
    expect(raised).toEqual([])
    expect(logged.some((line) => line.includes('given up'))).toBe(true)
  })
})
