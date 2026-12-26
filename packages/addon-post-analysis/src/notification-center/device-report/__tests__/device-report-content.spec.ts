/** What an energy summary says closed, says whole, and draws (planning#1629). */
import { judgeNotificationBlocks, type NotificationBlock } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NcTextCatalog } from '../../text-catalog.js'
import { type EnergyFacts, energySentence, energyText } from '../device-report-body.js'
import { energyBlocks } from '../device-report-content.js'
import type { EnergyReport, ReportLine } from '../device-report-read.js'
import { computeEnergyShares } from '../device-report-shares.js'
import { noPeaks, reportFixture } from './history-fake.js'

const italian = new NcTextCatalog({ language: 'it' })
const en = new NcTextCatalog({ language: 'en' })
const v = (value: number): ReportLine => ({ kind: 'value', value })
const NA: ReportLine = { kind: 'unknown' }
const ABSENT: ReportLine = { kind: 'absent' }

const previous = reportFixture({ producedKwh: v(18), houseKwh: v(15), exportedKwh: v(7) })
const facts = (over: Partial<EnergyReport> = {}, rest: Partial<EnergyFacts> = {}): EnergyFacts => ({
  report: reportFixture(over),
  previous,
  windowHours: 24,
  timezone: 'Europe/Rome',
  ...rest,
})
const NONE = computeEnergyShares({
  producedKwh: null,
  exportedKwh: null,
  importedKwh: null,
  houseKwh: null,
  heatPumpKwh: null,
  hasHeatPump: false,
  chargedKwh: 0,
  dischargedKwh: 0,
})
/** A system that has nothing: a case adds the one part it is about. */
const bare: Partial<EnergyReport> = {
  producedKwh: ABSENT,
  exportedKwh: ABSENT,
  importedKwh: ABSENT,
  houseKwh: ABSENT,
  heatPumpKwh: ABSENT,
  chargedKwh: ABSENT,
  dischargedKwh: ABSENT,
  socPct: ABSENT,
  storedKwh: ABSENT,
  capacityKwh: ABSENT,
  selfConsumptionPct: ABSENT,
  peaks: { solar: noPeaks, house: noPeaks, grid: noPeaks, heatPump: noPeaks, storage: noPeaks },
  shares: NONE,
  curve: [],
}
type KindOf<K> = Extract<NotificationBlock, { kind: K }>
const figuresOf = (blocks: readonly NotificationBlock[] | undefined) =>
  blocks?.find((b): b is KindOf<'figures'> => b.kind === 'figures')?.figures
const stepsOf = (blocks: readonly NotificationBlock[] | undefined) =>
  blocks?.find((b): b is KindOf<'steps'> => b.kind === 'steps')
const rowsOf = (blocks: readonly NotificationBlock[] | undefined) =>
  blocks
    ?.find((b): b is KindOf<'list'> => b.kind === 'list')
    ?.sections.flatMap(({ rows }) => rows) ?? []

describe('the closed sentence', () => {
  it('says what was produced, against the window before, and the self-sufficiency', () => {
    expect(energySentence(italian, facts())).toBe(
      'Prodotti 20 kWh, 2 kWh in più delle 24 h prima, autosufficienza 75 %',
    )
    expect(energySentence(en, facts({ producedKwh: v(15.5) }))).toBe(
      'Produced 15.5 kWh, 2.5 kWh less than in the 24 h before, self-sufficiency 75 %',
    )
    expect(energySentence(en, facts({ producedKwh: v(18.02) }))).toContain('as in the 24 h before')
    // The difference is the one between the two numbers as they are written.
    expect(energySentence(en, facts({ producedKwh: v(123.44) }))).toContain(
      'Produced 123.4 kWh, 105.4 kWh more than',
    )
  })

  it('compares with nothing when nothing before it is known', () => {
    const alone = 'Produced 20 kWh, self-sufficiency 75 %'
    expect(energySentence(en, facts({}, { previous: null }))).toBe(alone)
    const unread = reportFixture({ producedKwh: NA })
    expect(energySentence(en, facts({}, { previous: unread }))).toBe(alone)
  })

  it('says that the production could not be read, never 0', () => {
    expect(energySentence(italian, facts({ producedKwh: NA, houseKwh: NA, shares: NONE }))).toBe(
      'Produzione n/d, prelevati dalla rete 4 kWh, come nelle 24 h prima',
    )
  })

  it('says no self-sufficiency for a system with no source of its own', () => {
    const shares = computeEnergyShares({
      producedKwh: null,
      exportedKwh: null,
      importedKwh: 9,
      houseKwh: 9,
      heatPumpKwh: null,
      hasHeatPump: false,
      hasOwnSource: false,
      chargedKwh: 0,
      dischargedKwh: 0,
    })
    const load = facts({ ...bare, houseKwh: v(9), importedKwh: v(9), shares })
    expect(energySentence(en, load)).not.toContain('self-sufficiency')
    expect(figuresOf(energyBlocks(en, load))?.map(({ label }) => label)).toEqual([
      'Used, kWh',
      'Imported, kWh',
    ])
  })

  it('leads with the house for a system that produces nothing', () => {
    expect(energySentence(en, facts({ ...bare, houseKwh: v(16) }))).toBe(
      'The house used 16 kWh, 1 kWh more than in the 24 h before',
    )
  })
})

describe('the drawing', () => {
  it('has four figures, each with the value of the window before', () => {
    expect(figuresOf(energyBlocks(italian, facts()))).toEqual([
      { value: '20', label: 'Prodotta, kWh', detail: '18 kWh prima' },
      { value: '16', label: 'Consumata, kWh', detail: '15 kWh prima' },
      { value: '6', label: 'Immessa, kWh', detail: '7 kWh prima' },
      { value: '75 %', label: 'Autosufficienza', detail: '75 % prima' },
    ])
    const alone = figuresOf(energyBlocks(en, facts({}, { previous: null })))
    expect(alone?.some((figure) => figure.detail !== undefined)).toBe(false)
  })

  it('draws sun and house over the day, in the hours of the house', () => {
    const steps = stepsOf(energyBlocks(italian, facts()))
    expect(steps?.title).toBe('Potenza media, sole e casa')
    expect(steps?.steps[0]?.time).toBe('09:00')
    expect(steps?.steps[3]).toEqual({ time: '21:00', text: 'Sole 3,2 kW', value: 'Casa 700 W' })
  })

  it('tells the hours that exist on the night the clocks go back', () => {
    const from = Date.UTC(2026, 9, 24, 19)
    const curve = [0, 1, 2, 3, 4, 5].map((at) => ({
      fromMs: from + at * 4 * 3_600_000,
      solarW: v(0),
      houseW: v(300),
    }))
    const steps = stepsOf(energyBlocks(italian, facts({ curve })))
    // 02:00 to 03:00 is lived twice: four hours after 01:00 it is 04:00.
    expect(steps?.steps.map(({ time }) => time)).toEqual([
      '21:00',
      '01:00',
      '04:00',
      '08:00',
      '12:00',
      '16:00',
    ])
  })

  it('says n/d for the hours nobody recorded', () => {
    const curve = reportFixture().curve.map((part, at) =>
      at === 2 ? { ...part, solarW: NA, houseW: NA } : part,
    )
    expect(stepsOf(energyBlocks(italian, facts({ curve })))?.steps[2]).toMatchObject({
      text: 'Sole n/d',
      value: 'Casa n/d',
    })
  })

  it('has no curve when no hour of it was read', () => {
    const curve = reportFixture().curve.map((part) => ({ ...part, solarW: NA, houseW: NA }))
    expect(stepsOf(energyBlocks(en, facts({ curve })))).toBeUndefined()
  })

  it('says where the energy of the house came from, then battery, heat pump and two peaks', () => {
    const rows = rowsOf(energyBlocks(italian, facts()))
    expect(rows.map(({ title, value, detail }) => [title, value, detail])).toEqual([
      ['Solare', '9 kWh \u00B7 56,3 %', undefined],
      ['Batteria', '3 kWh \u00B7 18,8 %', undefined],
      ['Rete', '4 kWh \u00B7 25 %', undefined],
      ['Batteria', '72 %', 'Caricata 5 kWh, scaricata 3 kWh, contiene 7,2 di 10 kWh'],
      ['Pompa di calore', '4 kWh', '25 % della casa'],
      ['Picco solare', '4,2 kW alle 13:05', undefined],
      ['Picco casa, senza pompa di calore', '2,9 kW alle 19:00', undefined],
    ])
  })

  it('lists no source when they contradict each other, as when the grid charged the battery', () => {
    const shares = computeEnergyShares({
      producedKwh: 2,
      exportedKwh: 0,
      importedKwh: 12,
      houseKwh: 10,
      heatPumpKwh: null,
      hasHeatPump: false,
      chargedKwh: 5,
      dischargedKwh: 1,
    })
    const rows = rowsOf(
      energyBlocks(en, facts({ houseKwh: v(10), importedKwh: v(12), dischargedKwh: v(1), shares })),
    )
    expect(rows.map(({ title }) => title)).toEqual([
      'Grid import',
      'Battery',
      'Heat pump',
      'Solar peak',
      'House peak, without the heat pump',
    ])
  })

  it('leaves out what a system with production alone does not have', () => {
    const solar = facts({
      ...bare,
      producedKwh: v(12),
      peaks: { ...reportFixture().peaks, house: noPeaks },
      curve: reportFixture().curve.map((part) => ({ ...part, houseW: ABSENT })),
    })
    const blocks = energyBlocks(en, solar)
    expect(figuresOf(blocks)?.map(({ label }) => label)).toEqual(['Produced, kWh'])
    expect(rowsOf(blocks).map(({ title }) => title)).toEqual(['Solar peak'])
    expect(stepsOf(blocks)?.title).toBe('Average power, sun')
    expect(stepsOf(blocks)?.steps[3]).toEqual({ time: '21:00', text: 'Sun 3.2 kW' })
    expect(energyText(en, solar)).not.toMatch(/house|battery|grid|heat|n\/a/i)
  })

  it('leaves out what a system with consumption alone does not have', () => {
    const load = facts({
      ...bare,
      importedKwh: v(9),
      peaks: { ...reportFixture().peaks, solar: noPeaks, heatPump: noPeaks },
      curve: reportFixture().curve.map((part) => ({ ...part, solarW: ABSENT })),
    })
    const blocks = energyBlocks(en, load)
    expect(figuresOf(blocks)?.map(({ label }) => label)).toEqual(['Imported, kWh'])
    expect(rowsOf(blocks).map(({ title }) => title)).toEqual(['House peak'])
    expect(energyText(en, load)).not.toMatch(/produced|solar|n\/a/i)
  })

  it('draws a figure that could not be read as n/a, with no comparison', () => {
    expect(figuresOf(energyBlocks(en, facts({ producedKwh: NA })))?.[0]).toEqual({
      value: 'n/a',
      label: 'Produced, kWh',
    })
  })

  it('leaves out what the words beside it say already', () => {
    const blocks = energyBlocks(en, facts(), new Set(['produced', 'soc', 'peakSolar', 'heatPump']))
    expect(figuresOf(blocks)?.map(({ label }) => label)).toEqual([
      'Used, kWh',
      'Exported, kWh',
      'Self-sufficiency',
      'Imported, kWh',
    ])
    expect(JSON.stringify(blocks)).not.toMatch(/72 %|Solar peak|Heat pump/)
    const all = energyBlocks(en, facts(), new Set(['summary']))
    expect(all?.map(({ kind }) => kind)).toEqual(['steps'])
  })

  it.each([
    ['it', italian],
    ['en', en],
  ])('is drawn whole on a phone, every word of it (%s)', (_name, texts) => {
    const wide = facts({
      producedKwh: v(1123.4),
      houseKwh: v(118.6),
      exportedKwh: v(104.7),
      chargedKwh: v(12.3),
      dischargedKwh: v(11.8),
    })
    for (const own of [facts(), wide, facts({ ...bare, producedKwh: v(1) })]) {
      const verdict = judgeNotificationBlocks(energyBlocks(texts, own))
      expect(verdict).toMatchObject({ ok: true, whole: true })
    }
  })
})

describe('the whole text, for whoever draws nothing', () => {
  it('starts with the sentence and says every part once', () => {
    expect(energyText(italian, facts())).toBe(
      [
        'Prodotti 20 kWh, 2 kWh in più delle 24 h prima, autosufficienza 75 %',
        'Ultime 24 h',
        'Immessa in rete: 6 kWh (7 kWh prima)',
        'Prelevata dalla rete: 4 kWh (4 kWh prima)',
        'Casa: 16 kWh (15 kWh prima)',
        'La casa è alimentata da: Solare 56,3 %, Batteria 18,8 %, Rete 25 %',
        'Pompa di calore: 4 kWh (25 % della casa)',
        'Batteria: caricata 5 kWh / scaricata 3 kWh',
        'Stato attuale: 72 % (7,2 di 10 kWh)',
        'Picco solare: 4,2 kW alle 13:05',
        'Picco casa, senza pompa di calore: 2,9 kW alle 19:00',
      ].join('\n'),
    )
  })

  it('says the total in the words of the operator when he wrote them, and not in ours too', () => {
    const texts = new NcTextCatalog({
      language: 'it',
      overrides: { it: { 'device-report.energy.line.produced': 'Dal tetto: {{value}}' } },
    })
    const text = energyText(texts, facts())
    expect(text).toContain('Dal tetto: 20 kWh (18 kWh prima)')
    expect(text).not.toContain('Prodotti')
    expect(text).toMatch(/^Autosufficienza 75 %\n/)
  })

  it('fits the caption of a chat picture', () => {
    expect(energyText(italian, facts()).length).toBeLessThan(900)
  })
})
