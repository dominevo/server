/**
 * planning#1145 — the dwell rule's live lines: the parser that refuses what it cannot read, the
 * sentence per phase, and the component that renders an UNKNOWN answer as unknown, never as idle
 * (D315).
 */
import { formatLocaleDateTime, formatLocaleTime } from '@dominevo/ui-library'
import { render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import itJson from '../../../i18n/it.json'
import { DwellStatusLines } from '../NotificationRuleStatus'
import {
  dwellGateLine,
  dwellHeadline,
  dwellSensorLine,
  type NcDwellSensorStatus,
  type NcDwellStatus,
  parseRuleStatus,
} from '../notification-rule-status'

const AT = Date.UTC(2026, 11, 12, 20, 0, 0)
const MIN = 60_000
const BASE = {
  sensorId: 9201,
  sensorKind: 'contact',
  lastReadAt: AT - 4_000,
  lastReadFailed: false,
}

const RAW_STATUS = {
  kind: 'dwell',
  at: AT,
  state: 'raised',
  afterSec: 600,
  repeatEverySec: 900,
  scope: 'named',
  truncated: false,
  gate: { deviceReading: { deviceId: 9100, verdict: false, value: 0, unit: 'mm/h' } },
  sensors: [{ ...BASE, phase: 'holding', since: AT - 7 * MIN, dueAt: AT + 3 * MIN }],
}

function status(overrides: Partial<NcDwellStatus>): NcDwellStatus {
  const parsed = parseRuleStatus({ ...RAW_STATUS, ...overrides })
  if (parsed === null || parsed.kind !== 'dwell') throw new Error('fixture must parse')
  return parsed
}

describe('parseRuleStatus — dwell', () => {
  it('accepts a dwell answer and keeps every field', () => {
    expect(parseRuleStatus(RAW_STATUS)).toEqual(RAW_STATUS)
  })

  it('keeps an explicit null sensors list (UNKNOWN) with its reason', () => {
    const raw = { ...RAW_STATUS, sensors: null, reason: 'not-evaluating' }
    expect(parseRuleStatus(raw)).toEqual(raw)
  })

  it('rejects an unknown phase', () => {
    expect(parseRuleStatus({ ...RAW_STATUS, sensors: [{ ...BASE, phase: 'dozing' }] })).toBeNull()
  })

  it('rejects a sensors value that is neither a list nor null', () => {
    expect(parseRuleStatus({ ...RAW_STATUS, sensors: 'none' })).toBeNull()
    expect(parseRuleStatus({ ...RAW_STATUS, sensors: {} })).toBeNull()
    const { sensors: _omitted, ...withoutSensors } = RAW_STATUS
    expect(parseRuleStatus(withoutSensors)).toBeNull()
  })

  it('rejects a sensor missing the fields of its phase', () => {
    expect(
      parseRuleStatus({ ...RAW_STATUS, sensors: [{ ...BASE, phase: 'owed', since: 1 }] }),
    ).toBeNull()
  })
})

const NOW = AT + 2 * MIN

describe('dwellSensorLine', () => {
  const line = (sensor: NcDwellSensorStatus, s: NcDwellStatus = status({})): string =>
    dwellSensorLine(sensor, 'Garage', NOW, s)

  it('holding: elapsed and the remaining time to the notice', () => {
    expect(line({ ...BASE, phase: 'holding', since: AT - 7 * MIN, dueAt: AT + 3 * MIN })).toBe(
      'Garage: held for 9 min — notice in 1 min',
    )
  })

  it.each([
    ['gate-false', 'the gate is false'],
    ['gate-unreadable', 'the gate cannot be read'],
    ['sensor-unreadable', 'the sensor cannot be read'],
    ['next-pass', 'it goes out on the next pass'],
  ] as const)('owed, blocked by %s', (blockedBy, why) => {
    expect(
      line({
        ...BASE,
        phase: 'owed',
        since: AT - 8 * MIN,
        dueAt: AT - MIN,
        gateEpoch: 0,
        blockedBy,
      }),
    ).toBe(`Garage: held for 10 min — notice due, waiting: ${why}`)
  })

  it('notified: names the next repeat, or that repeat is off', () => {
    const notified = {
      ...BASE,
      phase: 'notified',
      since: AT - 20 * MIN,
      firedCount: 1,
      lastFiredAt: AT - 10 * MIN,
      gateFalseSince: null,
      reopensAt: null,
      notifyOnEnd: false,
    } as const
    expect(line({ ...notified, nextRepeatAt: AT + 5 * MIN })).toMatch(
      /^Garage: notified at .+ · next repeat at .+$/,
    )
    expect(
      line({ ...notified, nextRepeatAt: null }, status({ repeatEverySec: undefined })),
    ).toMatch(/· repeat off$/)
  })

  it('notified with a closed gate: says since when and when it re-arms', () => {
    expect(
      line({
        ...BASE,
        phase: 'notified',
        since: AT - 20 * MIN,
        firedCount: 1,
        lastFiredAt: AT - 10 * MIN,
        nextRepeatAt: null,
        gateFalseSince: AT - 5 * MIN,
        reopensAt: AT + 25 * MIN,
        notifyOnEnd: false,
      }),
    ).toMatch(/gate false since .+, re-arms at .+/)
  })

  it('idle and every unknown reason are distinct sentences', () => {
    expect(line({ ...BASE, phase: 'idle' })).toBe('Garage: idle')
    expect(line({ ...BASE, phase: 'unknown', reason: 'not-read' })).toBe(
      'Garage: unknown — sensor not read yet',
    )
    expect(line({ ...BASE, phase: 'unknown', reason: 'read-failed' })).toBe(
      'Garage: unknown — the read failed',
    )
    expect(line({ ...BASE, phase: 'unknown', reason: 'no-level' })).toBe(
      'Garage: unknown — the sensor reports no level',
    )
  })

  it('a failed last read on a known phase is said, not hidden', () => {
    expect(line({ ...BASE, lastReadFailed: true, phase: 'idle' })).toBe(
      'Garage: idle · last read failed',
    )
  })
})

describe('dwellSensorLine — notified details', () => {
  const notified = {
    ...BASE,
    phase: 'notified',
    since: AT - 20 * MIN,
    firedCount: 1,
    lastFiredAt: AT - 10 * MIN,
    nextRepeatAt: null,
    gateFalseSince: null,
    reopensAt: null,
    notifyOnEnd: false,
  } as const
  const line = (sensor: NcDwellSensorStatus): string =>
    dwellSensorLine(sensor, 'Garage', NOW, status({}))

  it('no repeat left and no closed gate: "no more repeats"', () => {
    expect(line(notified)).toMatch(/no more repeats/)
  })

  it('a repeat parked by a closed gate is NOT "no more repeats"', () => {
    const text = line({ ...notified, gateFalseSince: AT - 5 * MIN, reopensAt: AT + 25 * MIN })
    expect(text).not.toMatch(/no more repeats/)
    expect(text).toMatch(/gate false since .+, re-arms at .+/)
  })

  it('says it will also notify when it clears', () => {
    expect(line({ ...notified, notifyOnEnd: true })).toMatch(/will also notify when it clears/)
    expect(line(notified)).not.toMatch(/when it clears/)
  })

  it('an instant more than 12 h away carries its date, a near one is a bare clock', () => {
    const far = line({ ...notified, lastFiredAt: AT - 30 * 60 * MIN })
    const near = line(notified)
    const clock = formatLocaleTime(AT - 10 * MIN, { hour: '2-digit', minute: '2-digit' })
    expect(near).toContain(`notified at ${clock}`)
    expect(far).toContain(formatLocaleDateTime(AT - 30 * 60 * MIN))
  })
})

describe('dwellHeadline and dwellGateLine', () => {
  it('says how many sensors and the wait', () => {
    expect(dwellHeadline(status({}))).toBe('1 sensor watched · notice after 10 min raised')
  })

  it('unknown sensors state the reason and never read as an empty list', () => {
    const text = dwellHeadline(status({ sensors: null, reason: 'not-evaluating' }))
    expect(text).toBe('Watched sensors unknown — this node does not evaluate rules')
  })

  it('an empty kind-scoped list says nothing is held', () => {
    expect(dwellHeadline(status({ sensors: [], scope: 'kind' }))).toBe('No sensor is being held')
  })

  it('the gate line carries the verdict and the reading; an unreadable gate is not false', () => {
    const name = (id: number): string => `dev ${String(id)}`
    expect(dwellGateLine(status({}), name)).toBe('Gate on dev 9100 reading: false (0.0 mm/h)')
    const cold = status({
      gate: { deviceReading: { deviceId: 9100, verdict: null, value: null } },
    })
    expect(dwellGateLine(cold, name)).toBe('Gate on dev 9100 reading: cannot be read')
  })
})

async function renderLines(language: 'en' | 'it', value: NcDwellStatus): Promise<void> {
  const i18n = i18next.createInstance()
  await i18n.use(initReactI18next).init({
    resources: { en: { translation: en }, it: { translation: itJson } },
    lng: language,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <DwellStatusLines status={value} now={NOW} name={(id) => `dev ${String(id)}`} />
    </I18nextProvider>,
  )
}

describe('DwellStatusLines', () => {
  it('sensors null renders the unknown headline and NOT idle (D315)', async () => {
    await renderLines('en', status({ sensors: null, reason: 'rule-disabled' }))
    const text = screen.getByTestId('nc-dwell-status-headline').textContent
    expect(text).toBe('Watched sensors unknown — the rule is disabled')
    expect(screen.queryByText(/idle/i)).toBeNull()
    expect(screen.queryByTestId('nc-dwell-status-sensor')).toBeNull()
  })

  it('an idle sensor renders idle', async () => {
    await renderLines('en', status({ sensors: [{ ...BASE, phase: 'idle' }] }))
    expect(screen.getByTestId('nc-dwell-status-sensor').textContent).toBe('dev 9201: idle')
  })

  it('renders one line per sensor and the gate line', async () => {
    await renderLines('en', status({}))
    expect(screen.getAllByTestId('nc-dwell-status-sensor')).toHaveLength(1)
    expect(screen.getByTestId('nc-dwell-status-gate').textContent).toContain('reading: false')
  })

  it('every dwell sentence exists in Italian too', () => {
    const keysOf = (catalog: typeof en): string[] =>
      Object.keys(catalog.helpers.notificationRuleStatus).filter((key) => key.startsWith('dwell'))
    const english = keysOf(en)
    expect(english.length).toBeGreaterThan(10)
    expect(keysOf(itJson as typeof en)).toEqual(english)
  })
})
