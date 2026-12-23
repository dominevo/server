/**
 * planning#1498 — a summary that is exactly ONE consumable says it in one plain
 * sentence: no section heading, no device heading, no bullet, since when, and
 * the history's facts when it has them.
 */
import { DeviceType, NcRuleInputSchema, type NcRule, type NcRuleInput } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { NcOpenAlert } from '../../alerts/open-alert.js'
import type { NcDeviceIdentity } from '../../device-directory.js'
import {
  incomingFromConsumableBand,
  incomingFromProviderConsumableBand,
  type NcSystemEventFacts,
} from '../../event-intake.js'
import { NcTextCatalog } from '../../text-catalog.js'
import type { NcConsumableHistoryFacts } from '../consumable-history.js'
import { stateSources, type NcStateSourcePorts } from '../state-sources.js'
import { collectStateSummary, stateSummaryText } from '../state-summary.js'

const NOW = Date.UTC(2026, 11, 23, 12, 0)
const at = (day: number, h: number, m: number): number => Date.UTC(2026, 11, day, h, m)
const FACTS: NcSystemEventFacts = { eventId: 'x', timestamp: NOW, category: 'test', data: {} }
const DEVICES: Readonly<Record<number, NcDeviceIdentity>> = {
  5357: { deviceId: 5357, type: DeviceType.Sensor, name: 'Fontanella', isCamera: false },
  4385: { deviceId: 4385, type: 'vacuum', name: 'Robot', isCamera: false },
}
const lookup = (id: number): NcDeviceIdentity | undefined => DEVICES[id]

type Form = 'tank' | 'product' | 'bin'
interface Reading {
  readonly level: number | null
  readonly status?: string | null
}

function provider(
  deviceId: number,
  key: string,
  form: Form,
  since: number,
  reading?: Reading,
  attention: 'low' | 'full' = form === 'bin' ? 'full' : 'low',
): NcOpenAlert {
  const subject = incomingFromProviderConsumableBand({
    facts: FACTS,
    deviceId,
    band: 'low',
    item: { key, label: key, form },
    attention,
    identity: lookup(deviceId),
  }).subject.systemEvent
  if (subject === undefined) throw new Error('no subject')
  return {
    family: 'consumable',
    since,
    subject,
    measured: false,
    ...(reading !== undefined
      ? { reading: { level: reading.level, status: reading.status ?? null } }
      : {}),
  }
}

function wear(deviceId: number, key: string, level: number | null, since: number): NcOpenAlert {
  const subject = incomingFromConsumableBand({
    facts: FACTS,
    deviceId,
    band: 'low',
    item: { key, label: key, level, status: level === null ? 'replace' : 'ok' },
    thresholdPercent: 15,
    identity: lookup(deviceId),
  }).subject.systemEvent
  if (subject === undefined) throw new Error('no subject')
  return {
    family: 'consumable',
    since,
    subject,
    measured: level !== null,
    reading: { level, status: null },
  }
}

function ports(alerts: readonly NcOpenAlert[]): NcStateSourcePorts {
  return {
    alerts: () => alerts,
    liveness: () => [],
    state: () => [],
    lookup,
    devicesAnswered: () => true,
    nodes: { complete: true, online: () => true },
    livenessHoldoffMs: 0,
  }
}

function ruleOf(systemEvent: Record<string, unknown>): NcRule {
  const input: NcRuleInput = NcRuleInputSchema.parse({
    name: 'Fontanella',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['device-consumable-low'], ...systemEvent } },
    targets: [{ targetId: 't' }],
  })
  return {
    ...input,
    id: 'r1',
    createdBy: 'admin',
    createdAt: 0,
    updatedAt: 0,
    enabled: true,
    disabledTargetIds: [],
  }
}

const PINNED = { deviceIds: [5357], consumableKeys: ['water'] }

function wordsOf(
  alerts: readonly NcOpenAlert[],
  opts: {
    readonly language?: 'it' | 'en'
    readonly rule?: NcRule
    readonly facts?: NcConsumableHistoryFacts
    readonly pinned?: boolean
  } = {},
) {
  const rule = opts.rule ?? ruleOf(PINNED)
  const summary = collectStateSummary({
    rule,
    sources: stateSources(ports(alerts)),
    nowMs: NOW,
    isMuted: () => false,
  })
  return stateSummaryText({
    texts: new NcTextCatalog({ language: opts.language ?? 'it' }),
    summary,
    nowMs: NOW,
    timeZone: 'UTC',
    single: { facts: opts.facts, pinned: opts.pinned ?? true },
  })
}

describe('one consumable, measured empty', () => {
  const empty = provider(5357, 'water', 'tank', at(22, 8, 17), { level: 0.1 })

  it('says since when it ran out when the history knows', () => {
    const facts = { emptySince: at(22, 21, 10) }
    expect(wordsOf([empty], { facts }).text).toBe('Serbatoio vuoto da ieri alle 21:10.')
    expect(wordsOf([empty], { facts, language: 'en' }).text).toBe(
      'Empty since yesterday at 09:10 PM.',
    )
  })

  it('without the moment it ran out, words the episode start so it stays true', () => {
    expect(wordsOf([empty]).text).toBe('Serbatoio vuoto, segnalato da ieri alle 08:17.')
    expect(wordsOf([empty], { language: 'en' }).text).toBe(
      'Empty, flagged since yesterday at 08:17 AM.',
    )
  })

  it('a status of empty with no level reads empty too', () => {
    const byStatus = provider(5357, 'water', 'tank', at(22, 8, 17), {
      level: null,
      status: 'empty',
    })
    expect(wordsOf([byStatus], { facts: { emptySince: at(23, 7, 5) } }).text).toBe(
      'Serbatoio vuoto da oggi alle 07:05.',
    )
  })

  it('adds the last refill from the history, only for a refilled form', () => {
    const facts = { emptySince: at(22, 21, 10), refilledAt: at(19, 9, 0) }
    expect(wordsOf([empty], { facts }).text).toBe(
      'Serbatoio vuoto da ieri alle 21:10. Ultimo riempimento sabato.',
    )
    expect(wordsOf([empty], { facts, language: 'en' }).text).toBe(
      'Empty since yesterday at 09:10 PM. Last refilled on Saturday.',
    )
    const salt = provider(5357, 'water', 'product', at(22, 8, 17), { level: 0 })
    expect(wordsOf([salt], { facts }).text).toBe(
      "Non ce n'è più da ieri alle 21:10. Ultimo rifornimento sabato.",
    )
  })

  it('a refill a week or more back names the day and the month, with the right article', () => {
    const refilled = (day: number, language?: 'en') =>
      wordsOf([empty], { facts: { refilledAt: at(day, 9, 0) }, ...(language ? { language } : {}) })
        .text
    expect(refilled(2)).toContain('Ultimo riempimento il 2 dicembre.')
    expect(refilled(8)).toContain("Ultimo riempimento l'8 dicembre.")
    expect(refilled(11)).toContain("Ultimo riempimento l'11 dicembre.")
    expect(refilled(2, 'en')).toContain('Last refilled on 2 December.')
    // The weekday, yesterday and today take no article of their own.
    expect(refilled(19)).toContain('Ultimo riempimento sabato.')
    expect(refilled(19, 'en')).toContain('Last refilled on Saturday.')
    expect(refilled(22)).toContain('Ultimo riempimento ieri.')
    expect(refilled(22, 'en')).toContain('Last refilled yesterday.')
  })

  it('an empty-since a week or more back reads "dal" / "dall\'" and "since" in English', () => {
    const since = (day: number, language?: 'en') =>
      wordsOf([empty], {
        facts: { emptySince: at(day, 21, 10) },
        ...(language ? { language } : {}),
      }).text
    expect(since(12)).toBe('Serbatoio vuoto dal 12 dicembre alle 21:10.')
    expect(since(8)).toBe("Serbatoio vuoto dall'8 dicembre alle 21:10.")
    expect(since(11)).toBe("Serbatoio vuoto dall'11 dicembre alle 21:10.")
    expect(since(12, 'en')).toBe('Empty since 12 December at 09:10 PM.')
  })

  it('the tank wording takes no gender from the item: it says serbatoio', () => {
    const food = provider(5357, 'water', 'tank', at(22, 8, 17), { level: 0 })
    expect(wordsOf([food], { facts: { emptySince: at(22, 21, 10) } }).text).toBe(
      'Serbatoio vuoto da ieri alle 21:10.',
    )
    expect(wordsOf([food]).text).toBe('Serbatoio vuoto, segnalato da ieri alle 08:17.')
  })
})

describe('one consumable, low but not empty', () => {
  const low = provider(5357, 'water', 'tank', at(22, 8, 17), { level: 7 })

  it('says the level and since when it went low', () => {
    expect(wordsOf([low]).text).toBe('Al 7%, in esaurimento da ieri alle 08:17.')
    expect(wordsOf([low], { language: 'en' }).text).toBe(
      'At 7%, running low since yesterday at 08:17 AM.',
    )
  })

  it('takes the Italian article the number asks for', () => {
    const level = (n: number) =>
      wordsOf([provider(5357, 'water', 'tank', at(22, 8, 17), { level: n })]).text
    expect(level(8)).toBe("All'8%, in esaurimento da ieri alle 08:17.")
    expect(level(11)).toBe("All'11%, in esaurimento da ieri alle 08:17.")
    expect(level(1.4)).toBe('Al 1%, in esaurimento da ieri alle 08:17.')
  })

  it('an empty-looking history does not turn a measured 7% into empty', () => {
    expect(wordsOf([low], { facts: { emptySince: at(22, 21, 10) } }).text).toBe(
      'Al 7%, in esaurimento da ieri alle 08:17.',
    )
  })
})

describe('one consumable, no measured level', () => {
  it.each([
    ['tank', 'In esaurimento da oggi alle 07:55.', 'Running low since today at 07:55 AM.'],
    ['product', 'In esaurimento da oggi alle 07:55.', 'Running low since today at 07:55 AM.'],
  ] as const)('a %s says since when it was flagged, never empty', (form, it_, en) => {
    const alert = provider(5357, 'water', form, at(23, 7, 55))
    expect(wordsOf([alert]).text).toBe(it_)
    expect(wordsOf([alert], { language: 'en' }).text).toBe(en)
  })

  it('a full tank and a bin say full', () => {
    const tank = provider(5357, 'water', 'tank', at(23, 7, 55), undefined, 'full')
    expect(wordsOf([tank]).text).toBe('Serbatoio pieno da oggi alle 07:55.')
    const bin = provider(5357, 'water', 'bin', at(23, 7, 55))
    expect(wordsOf([bin]).text).toBe('Pieno da oggi alle 07:55.')
    expect(wordsOf([bin], { language: 'en' }).text).toBe('Full since today at 07:55 AM.')
    const measured = provider(5357, 'water', 'bin', at(23, 7, 55), { level: 92 })
    expect(wordsOf([measured]).text).toBe(
      'Quasi pieno da oggi alle 07:55.'.replace('Quasi', 'Al 92%, quasi'),
    )
  })

  it('a worn part says to replace it', () => {
    const part = wear(5357, 'water', null, at(23, 7, 55))
    expect(wordsOf([part]).text).toBe('Da sostituire da oggi alle 07:55.')
    expect(wordsOf([wear(5357, 'water', 12, at(23, 7, 55))]).text).toBe(
      'Al 12%, in esaurimento da oggi alle 07:55.',
    )
  })
})

describe('the sentence is plain: it is spoken aloud', () => {
  it('carries no heading, bullet, symbol or newline, in every form and language', () => {
    for (const language of ['it', 'en'] as const) {
      const cases = [
        provider(5357, 'water', 'tank', at(22, 8, 17), { level: 0 }),
        provider(5357, 'water', 'tank', at(22, 8, 17), { level: 7 }),
        provider(5357, 'water', 'product', at(22, 8, 17)),
        provider(5357, 'water', 'bin', at(22, 8, 17)),
        wear(5357, 'water', 9, at(22, 8, 17)),
      ]
      for (const alert of cases) {
        const words = wordsOf([alert], {
          language,
          facts: { emptySince: at(22, 21, 10), refilledAt: at(19, 9, 0) },
        })
        expect(words.text).not.toMatch(/[\n•]/)
        expect(words.text).not.toContain('Consum')
        expect(words.text).not.toContain('Fontanella')
        expect(words.sections[0]?.body).toBe(words.text)
        expect(words.sectionVars['summaryConsumables']).toBe(words.text)
        expect(words.count).toBe(1)
      }
    }
  })
})

describe('names', () => {
  const empty = provider(5357, 'water', 'tank', at(22, 8, 17), { level: 0 })

  it('a rule not pinned to one device and one key puts both names in front', () => {
    const text = wordsOf([empty], {
      rule: ruleOf({ deviceIds: [5357] }),
      pinned: false,
      facts: { emptySince: at(22, 21, 10) },
    }).text
    expect(text).toBe('Fontanella, acqua: Serbatoio vuoto da ieri alle 21:10.')
  })

  it('a pinned rule names nothing', () => {
    expect(wordsOf([empty], { facts: { emptySince: at(22, 21, 10) } }).text).toBe(
      'Serbatoio vuoto da ieri alle 21:10.',
    )
  })
})

describe('what is NOT a one-consumable summary stays as it was', () => {
  const rule = ruleOf({ deviceIds: undefined })
  const two = [
    provider(5357, 'water', 'tank', at(22, 8, 17), { level: 0 }),
    provider(4385, 'cleanWater', 'tank', at(22, 9, 0), { level: 5 }),
  ]

  it('two items: sections, headings and bullets; a measured 0 reads empty, not almost empty', () => {
    const words = wordsOf(two, { rule })
    expect(words.text).toContain('Consumabili:\n')
    expect(words.text).toContain('Fontanella:')
    expect(words.text).toMatch(/• .*: serbatoio vuoto/)
    expect(words.text).toContain('serbatoio quasi vuoto')
    expect(words.text.match(/serbatoio quasi vuoto/g)).toHaveLength(1)
  })

  it('a product measured empty reads empty in the overview, in English too', () => {
    const words = wordsOf(
      [provider(5357, 'water', 'product', at(22, 8, 17), { level: 0 }), two[1] as NcOpenAlert],
      { rule, language: 'en' },
    )
    expect(words.text).toContain('• water empty')
  })

  it('a section read with nothing open beside the one consumable is still one item', () => {
    const words = wordsOf([provider(5357, 'water', 'tank', at(22, 8, 17), { level: 0 })], {
      pinned: false,
      rule: ruleOf({
        kinds: ['device-consumable-low', 'device-battery-low'],
        deviceIds: undefined,
      }),
    })
    expect(words.text).toBe('Fontanella, acqua: Serbatoio vuoto, segnalato da ieri alle 08:17.')
  })
})
