import { describe, expect, it } from 'vitest'
import { renderRuleAiText, type NcRuleAiAnswer } from '../rule-ai-analyst.js'

/**
 * The occupancy verdict wording, pinned for `en` and `it` as it was when the
 * two sentences lived in a per-locale function table. They live in the text
 * catalog now; the output must not move.
 */
const agreed = (count: number, reason: string): NcRuleAiAnswer => ({
  shape: 'occupancy',
  confirmed: true,
  count,
  claimed: count,
  reason,
})
const refuted = (count: number, claimed: number, reason: string): NcRuleAiAnswer => ({
  shape: 'occupancy',
  confirmed: false,
  count,
  claimed,
  reason,
})

describe('occupancy verdict wording', () => {
  it.each([
    ['en', 0, 'Confirmed by the camera: 0.'],
    ['en', 1, 'Confirmed by the camera: 1.'],
    ['en', 12, 'Confirmed by the camera: 12.'],
    ['it', 0, 'Confermato dalla telecamera: 0.'],
    ['it', 2, 'Confermato dalla telecamera: 2.'],
    ['it', 12, 'Confermato dalla telecamera: 12.'],
  ] as const)('agreement %s count %d, no reason', (language, count, expected) => {
    expect(renderRuleAiText(agreed(count, ''), language, 30)).toBe(expected)
    expect(renderRuleAiText(agreed(count, '   '), language, 30)).toBe(expected)
  })

  it.each([
    ['en', 1, 2, 'NOT confirmed — the camera shows 1, not 2.'],
    ['en', 0, 3, 'NOT confirmed — the camera shows 0, not 3.'],
    ['en', 11, 7, 'NOT confirmed — the camera shows 11, not 7.'],
    ['it', 1, 2, 'NON confermato — la telecamera mostra 1, non 2.'],
    ['it', 0, 3, 'NON confermato — la telecamera mostra 0, non 3.'],
    ['it', 11, 7, 'NON confermato — la telecamera mostra 11, non 7.'],
  ] as const)('refutation %s %d vs %d, no reason', (language, seen, claimed, expected) => {
    expect(renderRuleAiText(refuted(seen, claimed, ''), language, 30)).toBe(expected)
  })

  it('appends the justification, capped, after the verdict', () => {
    expect(renderRuleAiText(agreed(2, 'two cars'), 'en', 30)).toBe(
      'Confirmed by the camera: 2. two cars',
    )
    expect(renderRuleAiText(agreed(2, 'due auto'), 'it', 30)).toBe(
      'Confermato dalla telecamera: 2. due auto',
    )
    expect(renderRuleAiText(refuted(0, 3, 'one two three four'), 'en', 2)).toBe(
      'NOT confirmed — the camera shows 0, not 3. one two…',
    )
    expect(renderRuleAiText(refuted(0, 3, 'uno due tre quattro'), 'it', 2)).toBe(
      'NON confermato — la telecamera mostra 0, non 3. uno due…',
    )
  })
})
