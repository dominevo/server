/** The words and the drawing of an occupancy change, from plain facts (planning#1627). */
import { judgeNotificationBlocks, NotificationBlocksSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  occupancyBlocks,
  type OccupancyFacts,
  occupancyText,
  type OccupancyVerdict,
} from '../occupancy-content.js'
import { shippedNcTextCatalog } from '../text-catalog.js'

const it_ = shippedNcTextCatalog('it')
const en = shippedNcTextCatalog('en')
const AT = Date.UTC(2026, 0, 10, 18, 42)
const MIN = 60_000

const taken: OccupancyFacts = {
  count: 2,
  capacity: 3,
  occupied: true,
  previousCount: 1,
  className: 'vehicle',
  atMs: AT,
  previousSinceMs: AT - 200 * MIN,
  timezone: 'UTC',
}
const freed: OccupancyFacts = {
  ...taken,
  count: 1,
  occupied: false,
  previousCount: 2,
  previousSinceMs: AT - 47 * MIN,
}

const figuresOf = (facts: OccupancyFacts, verdict?: OccupancyVerdict, said = {}) =>
  occupancyBlocks(it_, facts, verdict, said)?.flatMap((b) =>
    b.kind === 'figures' ? b.figures : [],
  ) ?? []

describe('the words', () => {
  it('say the count, the count before and how long the other state had lasted', () => {
    expect(occupancyText(it_, taken)).toBe('2 veicoli su 3, prima 1\nEra libero da 3 h 20 min')
    expect(occupancyText(it_, freed)).toBe('1 veicolo su 3, prima 2\nOccupato per 47 min')
    expect(occupancyText(en, taken)).toBe('2 vehicles of 3, 1 before\nHad been free for 3 h 20 min')
    expect(occupancyText(en, freed)).toBe('1 vehicle of 3, 2 before\nWas occupied for 47 min')
  })

  it('name the state when nobody saw the other one begin, and no count that is not known', () => {
    const { previousSinceMs: _since, previousCount: _count, ...bare } = taken
    expect(occupancyText(it_, bare)).toBe('2 veicoli su 3\nOra occupato')
    expect(occupancyText(it_, { ...bare, occupied: false })).toContain('Ora libero')
  })

  it('a start that is not before the change is no duration', () => {
    expect(occupancyText(it_, { ...taken, previousSinceMs: AT })).toContain('Ora occupato')
  })

  it('a rule that counts everything says objects', () => {
    const { className: _class, ...all } = taken
    expect(occupancyText(it_, { ...all, count: 1 })).toMatch(/^1 oggetto su 3/)
    expect(occupancyText(en, all)).toMatch(/^2 objects of 3/)
  })
})

describe('the last changes', () => {
  const changes = [
    { atMs: AT, occupied: true, count: 2 },
    { atMs: AT - 200 * MIN, occupied: false, count: 1 },
    { atMs: AT - 24 * 60 * MIN, occupied: true, count: 2 },
  ]
  const stepsOf = (facts: OccupancyFacts) =>
    occupancyBlocks(it_, facts)?.filter((b) => b.kind === 'steps')

  it('are listed under the figures, a change of another day with its day', () => {
    const blocks = occupancyBlocks(it_, { ...taken, recentChanges: changes })
    expect(blocks?.map((b) => b.kind)).toEqual(['figures', 'steps'])
    expect(blocks?.[1]).toEqual({
      kind: 'steps',
      title: 'Ultimi cambi',
      steps: [
        { time: '18:42', text: 'Occupato', value: '2 veicoli' },
        { time: '15:22', text: 'Libero', value: '1 veicolo' },
        { time: '18:42', text: 'Occupato', detail: '9 gen', value: '2 veicoli' },
      ],
    })
    const judged = judgeNotificationBlocks(NotificationBlocksSchema.parse(blocks))
    expect(judged.ok && judged.whole).toBe(true)
  })

  it('have no section when none is known, or only the one the notification is about', () => {
    expect(stepsOf(taken)).toEqual([])
    expect(stepsOf({ ...taken, recentChanges: changes.slice(0, 1) })).toEqual([])
  })

  it('ten of them, each of another day, are still told whole', () => {
    const recentChanges = Array.from({ length: 10 }, (_, n) => ({
      atMs: AT - n * 26 * 60 * MIN,
      occupied: n % 2 === 0,
      count: 12 - n,
    }))
    for (const texts of [it_, en]) {
      const judged = judgeNotificationBlocks(occupancyBlocks(texts, { ...taken, recentChanges }))
      expect(judged.ok && judged.whole).toBe(true)
    }
  })
})

describe('the drawing', () => {
  it('is the count and the time held, under the hour of the change', () => {
    const blocks = occupancyBlocks(it_, taken)
    expect(blocks).toEqual([
      {
        kind: 'figures',
        title: 'Alle 18:42',
        figures: [
          { value: '2 su 3', label: 'veicoli', detail: 'prima 1' },
          { value: '3 h 20', label: 'era libero', detail: 'dalle 15:22' },
        ],
      },
    ])
    const judged = judgeNotificationBlocks(NotificationBlocksSchema.parse(blocks))
    expect(judged.ok && judged.whole).toBe(true)
  })

  it('has the verdict only when there is one, with a short reason quoted', () => {
    expect(figuresOf(taken, { agreed: true, seen: 2, reason: 'due auto.' })[2]).toEqual({
      value: 'S\u00EC',
      label: 'verifica AI',
      detail: '\u201Cdue auto\u201D',
      tone: 'success',
    })
    expect(figuresOf(taken, { agreed: true })[2]).not.toHaveProperty('detail')
  })

  it('a refusal says what was seen, and a long reason has its own row', () => {
    const reason = 'Una sola auto, la seconda sagoma è un telo sul muretto'
    const blocks = occupancyBlocks(it_, taken, { agreed: false, seen: 1, reason })
    expect(figuresOf(taken, { agreed: false, seen: 1, reason })[2]).toMatchObject({
      value: 'No',
      detail: 'ne vede 1',
      tone: 'danger',
    })
    expect(blocks?.[1]).toMatchObject({
      kind: 'list',
      sections: [{ title: 'Verifica AI', rows: [{ title: reason }] }],
    })
  })

  it('leaves out what the words beside it say, and is nothing when that is all', () => {
    const { previousSinceMs: _since, ...unknown } = taken
    expect(figuresOf(taken, undefined, { count: true }).map((f) => f.label)).toEqual(['era libero'])
    expect(occupancyBlocks(it_, unknown, { agreed: true }, { count: true, verdict: true })).toBe(
      undefined,
    )
  })

  it('a state of days gives no hour: it would name the wrong day', () => {
    const [, held] = figuresOf({ ...taken, previousSinceMs: AT - 50 * 60 * MIN })
    expect(held).toEqual({ value: '2 d 2 h', label: 'era libero' })
  })
})
