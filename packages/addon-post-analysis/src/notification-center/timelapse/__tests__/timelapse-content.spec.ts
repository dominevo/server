/** What the notification of a finished window says and draws (planning#1627). */
import { describe, expect, it } from 'vitest'
import { makeRecordingLogger } from '../../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { countDetections } from '../detection-counts.js'
import { detectionMoments, mainMoments } from '../detection-moments.js'
import { footageCoverage } from '../footage-coverage.js'
import { timelapseBlocks, type TimelapseFacts, timelapseText } from '../timelapse-content.js'
import { buildTimelapseOutboxInputs, type TimelapseDeliveryInput } from '../timelapse-delivery.js'

const EN = new NcTextCatalog({ language: 'en' })
const IT = new NcTextCatalog({ language: 'it' })
const HOUR = 3_600_000
/** 22:00 to 07:00 in Rome, 21:00 to 06:00 UTC. */
const WINDOW = { startMs: Date.UTC(2027, 0, 5, 21), endMs: Date.UTC(2027, 0, 6, 6) }
const ROME = 'Europe/Rome'

const seen = (className: string, hour: number, minute: number, seconds: number) => {
  const firstSeen = WINDOW.startMs + ((hour + 2) % 24) * HOUR + minute * 60_000
  return { className, firstSeen, lastSeen: firstSeen + seconds * 1000 }
}
const NIGHT = [
  seen('person', 0, 12, 18),
  seen('animal', 2, 47, 6),
  seen('vehicle', 3, 0, 3 * 3600),
  seen('person', 6, 42, 41),
  { ...seen('package', 6, 42, 20) },
]
const factsOf = (tracks = NIGHT, over: Partial<TimelapseFacts> = {}): TimelapseFacts => ({
  window: WINDOW,
  timezone: ROME,
  coveragePercent: 100,
  counts: countDetections({ tracks }),
  moments: detectionMoments({ tracks }),
  ...over,
})
const QUIET = { counts: countDetections({ tracks: [] }), moments: [] }

describe('closed, a window', () => {
  it('says its hours in its own zone, the counts with people first, and the last person', () => {
    expect(timelapseText(IT, factsOf())).toBe(
      '22:00\u201307:00 \u00B7 2 persone, 1 veicolo, 1 animale e 1 pacco\nUltima persona alle 06:42',
    )
    expect(timelapseText(EN, factsOf())).toContain('\nLast person at 06:42')
  })

  it('with nothing in it says it was quiet', () => {
    expect(timelapseText(EN, factsOf([], QUIET))).toBe('22:00\u201307:00 \u00B7 Nothing to report')
  })

  it('with nothing in it and footage missing does not claim it was quiet', () => {
    expect(timelapseText(EN, factsOf([], { ...QUIET, coveragePercent: 40 }))).toBe(
      '22:00\u201307:00 \u00B7 Nothing detected, the recordings cover 40%',
    )
  })

  it('nobody watched says its hours and nothing else, recorded whole or not', () => {
    for (const coveragePercent of [100, 40]) {
      const facts = factsOf([], { ...QUIET, unwatched: true, coveragePercent })
      expect(timelapseText(EN, facts)).toBe('22:00\u201307:00')
      expect(timelapseBlocks(EN, facts)).toBeUndefined()
    }
  })

  it('whose detections could not be read claims no count and no last person', () => {
    expect(timelapseText(EN, factsOf(NIGHT, { counts: null }))).toBe(
      '22:00\u201307:00 \u00B7 The detections could not be read',
    )
  })
})

describe('opened, a window', () => {
  it('draws a figure per class and the moments in order, with their length', () => {
    expect(timelapseBlocks(IT, factsOf())).toEqual([
      {
        kind: 'figures',
        title: '22:00\u201307:00',
        figures: [
          { value: '2', label: 'persone' },
          { value: '1', label: 'veicolo' },
          { value: '1', label: 'animale' },
          { value: '1', label: 'pacco' },
        ],
      },
      {
        kind: 'steps',
        title: 'Momenti principali',
        steps: [
          { time: '00:12', text: 'Persona', value: '18 s' },
          { time: '02:47', text: 'Animale', value: '6 s' },
          { time: '03:00', text: 'Veicolo', value: '3 h' },
          { time: '06:42', text: 'Persona, pacco', value: '41 s' },
        ],
      },
    ])
  })

  it('compares with the day before only when it is known: a class it did not see is a true 0', () => {
    const previous = countDetections({ tracks: [seen('vehicle', 1, 0, 5)] })
    const [figures] = timelapseBlocks(EN, factsOf(NIGHT, { previous })) ?? []
    expect(figures).toMatchObject({
      figures: [
        { value: '2', detail: 'yesterday 0' },
        { value: '1', detail: 'yesterday 1' },
        { value: '1', detail: 'yesterday 0' },
        { value: '1', detail: 'yesterday 0' },
      ],
    })
  })

  it('says over the figures how much was recorded when it was not most of it', () => {
    expect(timelapseBlocks(EN, factsOf(NIGHT, { coveragePercent: 62 }))?.[0]).toMatchObject({
      title: '22:00\u201307:00 \u00B7 62% recorded',
    })
  })

  it.each([
    ['nothing in it', factsOf([], QUIET)],
    ['detections that could not be read', factsOf(NIGHT, { counts: null })],
  ])('draws nothing with %s', (_, facts) => {
    expect(timelapseBlocks(EN, facts)).toBeUndefined()
  })
})

describe('the main moments', () => {
  const many = [
    ...Array.from({ length: 20 }, (_, at) => seen('vehicle', 0, at * 3, 100 + at)),
    seen('animal', 1, 30, 1),
    seen('person', 2, 0, 5),
    seen('person', 3, 0, 9),
    seen('person', 4, 0, 1),
  ]

  it('hold the last person and one of each class, in order, and count the others', () => {
    const [, steps] = timelapseBlocks(EN, factsOf(many)) ?? []
    if (steps?.kind !== 'steps') throw new Error('no steps')
    expect(steps.steps.map(({ time, text }) => `${time} ${text}`)).toEqual([
      '00:57 Vehicle',
      '01:30 Animal',
      '02:00 Person',
      '03:00 Person',
      '04:00 Person',
    ])
    expect(steps.more).toBe(19)
  })

  it('are not swallowed by a car that stays for hours', () => {
    const moments = detectionMoments({
      tracks: [seen('vehicle', 0, 0, 4 * 3600), seen('person', 1, 0, 5)],
    })
    expect(moments).toHaveLength(2)
    expect(mainMoments(moments, 1)[0]?.classes).toEqual([{ className: 'person', count: 1 }])
  })

  it('keep to the classes the report asks for', () => {
    const moments = detectionMoments({ tracks: NIGHT, reportClasses: ['Person'] })
    expect(moments.flatMap(({ classes }) => classes.map(({ className }) => className))).toEqual([
      'person',
      'person',
    ])
  })
})

describe('the row of a finished window', () => {
  const payloadOf = (over: Partial<TimelapseDeliveryInput> = {}) =>
    buildTimelapseOutboxInputs({
      texts: EN,
      logger: makeRecordingLogger([]),
      ruleId: 'r',
      ruleName: 'Night',
      deviceId: 7,
      deviceName: 'Garden',
      window: WINDOW,
      timezone: ROME,
      targets: [{ targetId: 't' }],
      priority: 3,
      coverage: footageCoverage([WINDOW], WINDOW.startMs, WINDOW.endMs),
      exportId: 'e',
      denseRanges: 0,
      generatedAt: WINDOW.endMs,
      detections: countDetections({ tracks: NIGHT }),
      moments: detectionMoments({ tracks: NIGHT }),
      ...over,
    })[0]?.payload
  const kindsOf = (payload: ReturnType<typeof payloadOf>): string[] =>
    Object.keys(payload?.content?.data.collections ?? {}).map((name) => name.replace(/^b\d\./, ''))

  it('says its own text while closed and only draws once opened', () => {
    const payload = payloadOf()
    expect(kindsOf(payload)).toEqual(['figures', 'steps'])
    expect(payload).toMatchObject({
      bodyRepeatsContent: true,
      closed: { total: null, body: payload?.template?.body },
    })
  })

  it("keeps an author's words, over the drawing", () => {
    const payload = payloadOf({ template: { body: 'Good morning' } })
    expect(payload?.template?.body).toBe('Good morning')
    expect(kindsOf(payload)).toEqual(['figures', 'steps'])
    expect(payload).not.toHaveProperty('closed')
    expect(payload).not.toHaveProperty('bodyRepeatsContent')
  })

  it.each([
    '{{detectionSummary}}',
    '{{detections}} seen',
    '{{count_person}} people',
  ])('draws no figures under words of the author that say the counts: %s', (body) => {
    expect(kindsOf(payloadOf({ template: { body } }))).toEqual(['steps'])
  })

  it('shows a text the operator worded in the catalog, once opened too', () => {
    const texts = new NcTextCatalog({
      language: 'en',
      overrides: { en: { 'timelapse.body.window': '{{device}}, {{from}} to {{to}}' } },
    })
    const payload = payloadOf({ texts })
    expect(payload?.template?.body).toContain('Garden, 22:00 to 07:00')
    expect(payload).not.toHaveProperty('closed')
    expect(kindsOf(payload)).toEqual(['figures', 'steps'])
  })

  it('claims no count for a window nobody watched, in the words of an author either', () => {
    const unwatched = { detections: countDetections({ tracks: [] }), moments: [], unwatched: true }
    expect(payloadOf(unwatched)?.template?.body).toBe('22:00\u201307:00')
    const template = { body: 'Seen: {{detections}}{{detectionSummary}}' }
    expect(payloadOf({ ...unwatched, template })?.template?.body).toBe('Seen: ')
    expect(payloadOf({ ...unwatched, unwatched: false, template })?.template?.body).toBe('Seen: 0')
  })

  it('claims no count, in the words of an author, when the detections could not be read', () => {
    const payload = payloadOf({
      detectionsRead: false,
      template: { body: '[{{detections}}|{{detectionSummary}}|{{count_person}}]' },
    })
    expect(payload?.template?.body).toBe('[||]')
  })

  it('has no drawing for a quiet window', () => {
    const payload = payloadOf({ detections: countDetections({ tracks: [] }), moments: [] })
    expect(payload).not.toHaveProperty('content')
    expect(payload?.template?.body).toContain('Nothing to report')
  })
})
