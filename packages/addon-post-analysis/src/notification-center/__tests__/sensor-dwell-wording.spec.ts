/**
 * planning#1145: what a dwell notification SAYS — the default title and body per
 * kind and language, and the three variables a template can word it with.
 */
import { describe, expect, it } from 'vitest'
import { buildTemplateVars, renderRowTitle } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'
import type { NcSensorDwellFact } from '../rule-engine.js'
import { NcTextCatalog } from '../text-catalog.js'

const AT = 1_753_000_000_000
const MIN = 60_000

function dwellRow(
  kind: string,
  dwell: NcSensorDwellFact,
  over: { readonly title?: string } = {},
): NcOutboxEntry {
  return {
    id: 'r1:dwell:41:1:0:t',
    ruleId: 'r1',
    targetId: 't',
    deviceId: 41,
    recordKind: 'device-event',
    recordId: 'dwell:41:1:0',
    status: 'pending',
    attempts: 0,
    createdAt: AT,
    updatedAt: AT,
    nextAttemptAt: AT,
    payload: {
      ruleName: 'Porta aperta',
      delivery: 'device-event',
      priority: 3,
      media: 'none',
      ...(over.title !== undefined ? { template: { title: over.title } } : {}),
      subject: {
        deviceId: 41,
        className: kind,
        zones: [],
        timestamp: AT,
        sensor: { deviceId: 41, name: 'Front door' },
        sensorDwell: dwell,
      },
    },
  }
}

const first: NcSensorDwellFact = {
  phase: 'first',
  state: 'raised',
  n: 0,
  sinceMs: AT - 10 * MIN,
  heldMs: 10 * MIN,
}

describe('sensor dwell wording', () => {
  const en = new NcTextCatalog({ language: 'en' })
  const it_ = new NcTextCatalog({ language: 'it' })

  it('titles "<sensor> still open" in English and Italian, per kind', () => {
    const entry = dwellRow('contact', first)
    expect(renderRowTitle(en, entry, buildTemplateVars(en, entry, '', []))).toBe(
      'Front door still open',
    )
    expect(renderRowTitle(it_, entry, buildTemplateVars(it_, entry, '', []))).toBe(
      'Front door ancora aperto',
    )
    const lock = dwellRow('lock', first)
    expect(renderRowTitle(en, lock, buildTemplateVars(en, lock, '', []))).toBe(
      'Front door still unlocked',
    )
  })

  it('the end follow-up is titled as back to normal', () => {
    const entry = dwellRow('contact', { ...first, phase: 'end', n: 0 })
    expect(renderRowTitle(en, entry, buildTemplateVars(en, entry, '', []))).toBe(
      'Front door is back to normal',
    )
  })

  it('freezes heldFor / since / repeat for a template', () => {
    const repeat = dwellRow('contact', { ...first, phase: 'repeat', n: 2, heldMs: 75 * MIN })
    const vars = buildTemplateVars(en, repeat, '', [], 'UTC')
    expect(vars['heldFor']).toBe('1 h 15 min')
    expect(vars['repeat']).toBe('2')
    expect(vars['since']).not.toBe('')
    expect(vars['sensorState']).toBe('still open')
    const firstVars = buildTemplateVars(en, dwellRow('contact', first), '', [], 'UTC')
    expect(firstVars['heldFor']).toBe('10 minutes')
    expect(firstVars['repeat']).toBe('')
  })

  it('a hold under a minute does not read as empty', () => {
    const short = dwellRow('contact', { ...first, heldMs: 5_000 })
    expect(buildTemplateVars(en, short, '', [])['heldFor']).toBe('less than a minute')
  })

  it('the default body states how long, and an operator title still wins', () => {
    const entry = dwellRow('contact', first)
    const vars = buildTemplateVars(en, entry, '', [])
    expect(en.text({ key: 'sensor.dwell.body', vars })).toBe('still open for 10 minutes')
    const titled = dwellRow('contact', first, { title: 'Porta ferma {{heldFor}}' })
    expect(renderRowTitle(en, titled, buildTemplateVars(en, titled, '', []))).toBe(
      'Porta ferma 10 minutes',
    )
  })

  it('other rows carry empty dwell variables', () => {
    const plain = dwellRow('contact', first)
    const { sensorDwell: _dropped, ...subject } = plain.payload.subject
    const vars = buildTemplateVars(en, { ...plain, payload: { ...plain.payload, subject } }, '', [])
    expect([vars['heldFor'], vars['since'], vars['repeat']]).toEqual(['', '', ''])
  })
})
