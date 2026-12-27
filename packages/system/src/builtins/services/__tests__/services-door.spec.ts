import {
  SERVICE_LIST_BYTES_MAX,
  SERVICE_TEXT_MAX,
  serviceSource,
  type IServiceSourceProvider,
  type SourceValueAnswer,
  type SourceValueRef,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  ADMIN,
  ADMIN_TOKEN,
  MOON,
  NOW,
  type OtherAddon,
  openDoor,
  person,
  reading,
  tidesSource,
} from './door-world.js'

const caller = person('anna')
const LEVEL = { service: 'tides', item: 'house-1', value: 'level' }
const NEXT = { service: 'tides', item: 'house-1', list: 'next' }

/** The source answers `value` to whatever it is asked. */
function answering(over: Partial<SourceValueAnswer>): Partial<IServiceSourceProvider> {
  return {
    read: async ({ refs }) => ({ answers: refs.map((ref) => ({ ref, ...reading(), ...over })) }),
  }
}

async function readOne(source: Partial<IServiceSourceProvider>, ref = LEVEL) {
  const { door, lines } = openDoor(source)
  const { answers } = await door.read({ caller, refs: [ref] })
  return { answer: answers[0], warned: lines('warn') }
}

function rows(count: number, note: string) {
  return Array.from({ length: count }, (_, at) => ({ id: `r${at}`, level: at, note }))
}

function listing(given: Record<string, string | number | boolean | null>[]) {
  return tidesSource({
    readList: async ({ ref }) => ({ ref, rows: given, asOfMs: NOW, freshUntilMs: null }),
  })
}

describe('services: a value', () => {
  it('comes with its quantity, the unit to draw it in and its age', async () => {
    const { answer } = await readOne(answering({ staleSinceMs: NOW - 1 }))
    expect(answer).toEqual({
      value: 2,
      quantity: 'length',
      display: { unit: 'm', precision: null },
      asOfMs: NOW,
      freshUntilMs: NOW + 3_600_000,
      staleSinceMs: NOW - 1,
    })
  })

  it('the door keeps nothing: the next read gets the next answer', async () => {
    let level = 1
    const { door } = openDoor({
      read: async ({ refs }) => ({
        answers: refs.map((ref) => ({ ref, ...reading({ value: level }) })),
      }),
    })
    const first = await door.read({ caller, refs: [LEVEL] })
    level = 5
    const second = await door.read({ caller, refs: [LEVEL] })
    expect([first.answers[0]?.value, second.answers[0]?.value]).toEqual([1, 5])
  })

  it('an answer about something else is thrown away', async () => {
    const others: readonly SourceValueRef[] = [
      { item: 'bruno-1', value: 'level', args: {} },
      { item: 'house-1', value: 'note', args: {} },
      { item: 'house-1', value: 'level', args: { extra: 1 } },
    ]
    for (const ref of others) {
      const { answer, warned } = await readOne(answering({ ref }))
      expect(answer).toMatchObject({ value: null, reason: 'read-failed' })
      expect(warned.join()).toContain('not the one that was asked for')
    }
  })

  it.each([
    ['high'],
    [true],
    [Number.NaN],
  ])('a number answered as %s is not a value', async (value) => {
    expect((await readOne(answering({ value }))).answer).toMatchObject({
      value: null,
      reason: 'read-failed',
    })
  })

  it('a missing value keeps the reason of the service', async () => {
    const expired = await readOne(answering({ value: null, reason: 'expired' }))
    expect(expired.answer).toMatchObject({ value: null, reason: 'expired', asOfMs: NOW })
    expect((await readOne(answering({ value: null }))).answer?.reason).toBe('no-value')
  })

  it('a long text is cut', async () => {
    const long = answering({ value: 'x'.repeat(SERVICE_TEXT_MAX + 1) })
    const { answer } = await readOne(long, { ...LEVEL, value: 'note' })
    expect(answer?.value).toHaveLength(SERVICE_TEXT_MAX)
  })

  it('answers each ref in its place, whatever happens to the others', async () => {
    const moon = serviceSource(MOON, { read: async () => reading({ value: 40 }), now: () => NOW })
    const { door } = openDoor({}, [{ addonId: 'moon-addon', provider: moon }])
    const phase = { service: 'tides', item: 'house-1', value: 'phase' }
    const { answers } = await door.read({
      caller,
      refs: [
        { service: 'moon', value: 'lit' },
        { ...LEVEL, value: 'no-such-value' },
        LEVEL,
        { service: 'no-such-service', value: 'x' },
        { service: 'tides', value: 'level' },
        { service: 'moon', item: 'house-1', value: 'lit' },
        phase,
        { ...phase, args: { days: 9 } },
        { ...phase, args: { days: 1, more: true } },
      ],
    })
    expect(answers.map(({ value, reason }) => value ?? reason)).toEqual([
      40,
      'no-binding',
      2,
      'not-visible',
      'no-binding',
      'no-binding',
      'no-binding',
      'no-binding',
      'no-binding',
    ])
  })

  it('an addon’s own call reads for the house alone', async () => {
    const { door, calls } = openDoor()
    // What reaches the provider when no session is behind the call (a generated block).
    const { answers } = await Reflect.apply(door.read, door, [
      { refs: [LEVEL, { ...LEVEL, item: 'anna-1' }] },
    ])
    expect(answers).toMatchObject([{ value: 2 }, { value: null, reason: 'not-visible' }])
    expect(calls[0]).toMatchObject({ verb: 'listItems', input: { forUserId: null } })
  })
})

describe('services: an addon that does not answer', () => {
  it('costs the others nothing and is named', async () => {
    const { door, lines } = openDoor({}, [
      { addonId: 'off', provider: null },
      {
        addonId: 'broken',
        provider: tidesSource({ describe: async () => Promise.reject(new Error('boom')) }),
      },
    ])
    const catalog = await door.describe({ caller: ADMIN })
    expect(catalog.services.map(({ id }) => id)).toEqual(['tides'])
    expect(catalog.unavailable.toSorted()).toEqual(['broken', 'off'])
    expect(catalog.complete).toBe(false)
    expect(lines('warn').join()).toContain('boom')
  })

  it('is named to administrators; everybody else is told that something is missing', async () => {
    const { door } = openDoor({}, [{ addonId: 'off', provider: null }])
    expect(await door.describe({ caller })).toMatchObject({ complete: false, unavailable: [] })
    expect(await door.describe({ caller: ADMIN_TOKEN })).toMatchObject({ unavailable: ['off'] })
    expect(await openDoor().door.describe({ caller })).toMatchObject({ complete: true })
  })

  it('a service nobody offers and one that is not theirs read the same, silent or not', async () => {
    const outsider = person('anna', [])
    const answersOf = async (service: string, others: readonly OtherAddon[]) => {
      const { door } = openDoor({}, others)
      const asked = { caller: outsider, service, item: 'house-1' }
      const [value] = (await door.read({ ...asked, refs: [{ ...asked, value: 'level' }] })).answers
      return {
        value,
        items: await door.listItems(asked),
        rows: await door.readList({ ...asked, ref: { service, item: 'house-1', list: 'next' } }),
        run: await door.run({ ...asked, actionId: 'mark', args: { level: 1 } }),
      }
    }
    const off: readonly OtherAddon[] = [{ addonId: 'off', provider: null }]
    const silent = await answersOf('tides', off)
    expect(silent).toEqual(await answersOf('moon', off))
    expect(silent).toMatchObject({
      value: { reason: 'read-failed' },
      items: { reason: 'read-failed' },
      rows: { reason: 'read-failed' },
      run: { reason: 'failed' },
    })
    const known = await answersOf('tides', [])
    expect(known).toEqual(await answersOf('moon', []))
    expect(known).toMatchObject({
      value: { reason: 'not-visible' },
      run: { reason: 'not-visible' },
    })
  })

  it('items that cannot be listed are not an empty list', async () => {
    const { door } = openDoor({ listItems: async () => Promise.reject(new Error('boom')) })
    expect(await door.listItems({ caller, service: 'tides' })).toEqual({
      items: null,
      reason: 'read-failed',
    })
    expect((await door.read({ caller, refs: [LEVEL] })).answers[0]?.reason).toBe('read-failed')
  })

  it('of two services with one id the first stays, and the log says it', async () => {
    const twin = tidesSource({
      read: async ({ refs }) => ({
        answers: refs.map((ref) => ({ ref, ...reading({ value: 9 }) })),
      }),
    })
    const { door, lines } = openDoor({}, [{ addonId: 'zz-twin', provider: twin }])
    expect((await door.read({ caller, refs: [LEVEL] })).answers[0]?.value).toBe(2)
    expect(lines('warn').join()).toContain('zz-twin')
  })
})

describe('services: a list', () => {
  const read = (given: Record<string, string | number | boolean | null>[], limit?: number) =>
    openDoor(listing(given)).door.readList({
      caller,
      ref: { ...NEXT, ...(limit === undefined ? {} : { limit }) },
    })

  it('holds no more rows than declared, or than asked', async () => {
    expect((await read(rows(60, 'x'))).rows).toHaveLength(50)
    expect((await read(rows(60, 'x'), 3)).rows).toHaveLength(3)
  })

  it('is bounded in bytes, and says that rows are missing', async () => {
    // 50 rows of 500 three-byte characters are about 75 KB.
    const answer = await read(rows(50, '漢'.repeat(SERVICE_TEXT_MAX)))
    expect(answer.truncated).toBe(true)
    expect(answer.rows?.length).toBeGreaterThan(0)
    expect(Buffer.byteLength(JSON.stringify(answer.rows))).toBeLessThanOrEqual(
      SERVICE_LIST_BYTES_MAX,
    )
  })

  it('carries the declared columns and the key, nothing else', async () => {
    const answer = await read([
      { id: 'a', level: 1, note: 'low', secret: 'x' },
      { id: 'b', level: 'high', note: null },
      { level: 3 },
    ])
    expect(answer.rows).toEqual([
      { id: 'a', level: 1, note: 'low' },
      { id: 'b', level: null, note: null },
    ])
  })

  it('an answer about another list is thrown away', async () => {
    const { door } = openDoor({
      readList: async ({ ref }) => ({
        ref: { ...ref, item: 'bruno-1' },
        rows: rows(1, 'x'),
        asOfMs: NOW,
        freshUntilMs: null,
      }),
    })
    expect(await door.readList({ caller, ref: NEXT })).toMatchObject({
      rows: null,
      reason: 'read-failed',
    })
  })
})

describe('services: an action', () => {
  const run = (source: Partial<IServiceSourceProvider>, args = { level: 1 }, actionId = 'mark') => {
    const { door, calls } = openDoor(source)
    const ask = { caller, service: 'tides', item: 'anna-1', actionId, args }
    return door.run(ask).then((result) => ({
      result,
      ran: calls.filter(({ verb }) => verb === 'run').length,
    }))
  }

  it('runs once with the arguments it was given', async () => {
    expect(await run({})).toEqual({ result: { status: 'done' }, ran: 1 })
  })

  it('is refused before the service is asked when the arguments do not fit', async () => {
    expect(await run({}, { level: 11 })).toEqual({
      result: { status: 'refused', reason: 'invalid-args' },
      ran: 0,
    })
    expect((await run({}, { level: 1 }, 'nope')).result).toMatchObject({ reason: 'no-binding' })
  })

  it('hands on why the service said no, and says when it did not answer', async () => {
    const no = await run({ run: async () => ({ status: 'refused', message: 'closed' }) })
    expect(no.result).toEqual({ status: 'refused', reason: 'refused', message: 'closed' })
    const silent = await run({ run: async () => Promise.reject(new Error('boom')) })
    expect(silent.result).toEqual({ status: 'refused', reason: 'failed' })
  })
})

it('nothing can name a service yet, so nothing uses one', async () => {
  expect(await openDoor().door.usage({ service: 'tides', item: 'house-1' })).toEqual([])
  expect((await openDoor().door.describe({ caller: ADMIN })).services).toHaveLength(1)
})
