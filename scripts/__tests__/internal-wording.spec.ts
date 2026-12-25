/**
 * `lib/internal-wording.ts`: a decision id or a planning ticket is refused in a text read outside
 * this repository, a product model with the same spelling is not.
 */
import { describe, expect, it } from 'vitest'
import { decisionNumbers, internalWordingProblems, MODEL_NAMES } from '../lib/internal-wording.ts'

const RECORDS = new Set([3, 4, 42, 912, 1210])
const problems = (name: string, text: string): string[] =>
  internalWordingProblems([[name, text]], RECORDS)

describe('a decision id', () => {
  it('is refused, naming the method, the id and what to do', () => {
    expect(problems('demo.list', 'Lists the widgets (D1210).')).toEqual([
      expect.stringMatching(/^demo\.list: .*D1210.*Say what it does.*MODEL_NAMES\.demo/),
    ])
    expect(problems('demo.read', 'Reads one, see ADR-0042.')).toEqual([
      expect.stringMatching(/^demo\.read: .*ADR-0042/),
    ])
  })

  it('names every id of a text, once each', () => {
    expect(problems('demo.list', 'D1210, D912 and D1210.')).toHaveLength(2)
  })
})

describe('a product model', () => {
  it('passes when no record has its number', () => {
    expect(problems('demo.list', 'Reads a D9999 lens, a DS1 bus and an SD10 card.')).toEqual([])
  })

  it('passes with a letter after the number', () => {
    expect(problems('demo.list', 'For the D4H and the D4SH.')).toEqual([])
  })

  it('that shares its number with a record passes only on its own capability', () => {
    expect(problems('petFeeder.playSound', 'Play a sound (D3 / D4H / D4SH).')).toEqual([])
    expect(problems('demo.playSound', 'Play a sound (D3 / D4H / D4SH).')).toEqual([
      expect.stringContaining('D3'),
    ])
  })

  it('does not hide a decision id in the same text', () => {
    expect(problems('petFeeder.callPet', 'Call the pet on a D3, see D912.')).toEqual([
      expect.stringContaining('the decision D912'),
    ])
  })
})

describe('a ticket', () => {
  it.each([
    'Runs it (planning#1265).',
    'Shared API, see Task #184.',
    'First entry (#544).',
  ])('%s', (text) => {
    expect(problems('demo.run', text)).toEqual([expect.stringMatching(/^demo\.run: .*ticket/)])
  })

  it('an ordinal, a colour and an entity are not one', () => {
    expect(problems('demo.run', 'The #1 pick, in #aabbcc or #112233, with &#39;.')).toEqual([])
  })
})

describe('the real decision records', () => {
  it('are read from docs/decisions, both file name forms', () => {
    const real = decisionNumbers()
    expect(real.has(2)).toBe(true)
    expect(real.has(161)).toBe(true)
  })

  it('exist for every excepted model, else the exception is not needed', () => {
    const real = decisionNumbers()
    const stale = Object.values(MODEL_NAMES)
      .flat()
      .filter((model) => !real.has(Number(model.slice(1))))
    expect(stale).toEqual([])
  })
})
