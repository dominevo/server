import { describe, expect, it } from 'vitest'
import { serviceSource, type ServiceHandlers, type ServiceReading } from '../source.js'
import { FAKE_SERVICE, HOUR_MS } from './fake-service.js'

const NOW = 1_800_000_000_000
const REF = { item: 'b1', value: 'now.level', args: {} }

function reading(over: Partial<ServiceReading> = {}): ServiceReading {
  return { value: 2, asOfMs: NOW, freshUntilMs: NOW + HOUR_MS, ...over }
}

function source(over: Partial<ServiceHandlers> = {}) {
  return serviceSource(FAKE_SERVICE, { read: async () => reading(), now: () => NOW, ...over })
}

async function readOne(over: Partial<ServiceHandlers>) {
  const { answers } = await source(over).read({ service: 'tides', forUserId: null, refs: [REF] })
  return answers[0]
}

describe('serviceSource', () => {
  it('echoes the question beside its answer', async () => {
    expect(await readOne({})).toEqual({ ref: REF, ...reading() })
  })

  it('an answer older than `staleAfterMs` is not believed any more', async () => {
    const at = (asOfMs: number) => ({ read: async () => reading({ asOfMs, staleSinceMs: asOfMs }) })
    expect(await readOne(at(NOW - 6 * HOUR_MS))).toMatchObject({ value: 2 })
    expect(await readOne(at(NOW - 6 * HOUR_MS - 1))).toMatchObject({
      value: null,
      reason: 'expired',
    })
  })

  it('one value that cannot be read does not cost the others', async () => {
    const { answers } = await source({
      read: async ({ value }) => {
        if (value === 'rising') throw new Error('no answer')
        return reading()
      },
    }).read({ service: 'tides', forUserId: null, refs: [REF, { ...REF, value: 'rising' }] })
    expect(answers.map(({ value, reason }) => [value, reason])).toEqual([
      [2, undefined],
      [null, 'read-failed'],
    ])
  })

  it('an expired list is not an empty one', async () => {
    const list = async () => ({ rows: [], asOfMs: NOW - 7 * HOUR_MS, freshUntilMs: null })
    const ref = { item: 'b1', list: 'next', args: {}, limit: 5 }
    const answer = await source({ list }).readList({ service: 'tides', forUserId: null, ref })
    expect(answer).toMatchObject({ rows: null, reason: 'expired' })
  })

  it('refuses a service it does not offer', async () => {
    await expect(source().listItems({ service: 'other', forUserId: null })).rejects.toThrow(/other/)
  })
})
