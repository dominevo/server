/** The day a drained storage is expected to be empty, in words when it is near (planning#1740). */
import { describe, expect, it } from 'vitest'
import { buildTemplateVars } from '../dispatcher.js'
import { localizedDrainEstimate } from '../drain-estimate.js'
import { incomingFromSystemEvent } from '../event-intake.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NcTextCatalog, type NcLanguage } from '../text-catalog.js'

const HOUR = 3_600_000
/** Tue 2026-12-29, 22:30 in Rome. */
const NOW = Date.UTC(2026, 11, 29, 21, 30)

function said(
  language: NcLanguage,
  estimatedEmptyAtMs: number | null,
  sentAt = NOW,
): Readonly<{ body: string; vars: Readonly<Record<string, string>> }> {
  const incoming = incomingFromSystemEvent(
    {
      id: 'e1',
      timestamp: new Date(NOW),
      source: { type: 'core', id: 'hub' },
      category: 'storage.drain.progress',
      data: {
        locationId: 'recordingsLow:default',
        locationName: 'Low-res recordings',
        bytesRemaining: 42_300_000_000,
        rateBytesPerMs: 1,
        estimatedEmptyAtMs,
      },
    },
    () => undefined,
  )
  const systemEvent = incoming?.subject.systemEvent
  if (incoming === null || systemEvent === undefined) throw new Error('no system event')
  const entry: NcOutboxEntry = {
    id: 'r:e1:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 0,
    recordKind: 'object-event',
    recordId: 'e1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: NOW,
    updatedAt: NOW,
    payload: {
      ruleName: 'Storage',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: 0, className: 'event', zones: [], timestamp: NOW, systemEvent },
    },
  }
  const texts = new NcTextCatalog({ language })
  const vars = buildTemplateVars(texts, entry, '', [], 'Europe/Rome', undefined, undefined, sentAt)
  return { body: texts.text({ key: 'system.storage-drain-progress.body', vars }), vars }
}

describe('the estimated empty day', () => {
  it('is said in words, in both languages, by the calendar of the zone', () => {
    // Three hours later it is the next day in Rome.
    expect(said('it', NOW + 3 * HOUR).body).toMatch(/vuoto stimato domani \(mer 30 dic\)$/)
    expect(said('en', NOW + 3 * HOUR).body).toMatch(/estimated empty tomorrow \(Wed, Dec 30\)$/)
    expect(said('it', NOW + 48 * HOUR).body).toMatch(/vuoto stimato tra 2 giorni \(gio 31 dic\)$/)
  })

  it('counts from when the message leaves, not from when it was queued', () => {
    expect(said('it', NOW + 20 * HOUR, NOW + 10 * HOUR).body).toMatch(/oggi \(mer 30 dic\)$/)
  })

  it('a week ahead stays the date, and an unknown one stays unknown', () => {
    expect(said('it', NOW + 7 * 24 * HOUR).body).toMatch(/vuoto stimato 2027-01-05$/)
    expect(said('it', null).vars['etaDate']).toBe('unknown')
  })

  it('a text of the operator keeps the date it always had', () => {
    expect(said('it', NOW + 3 * HOUR).vars['etaDate']).toBe('2026-12-30')
  })

  it('a row queued before the words existed still says its date', () => {
    const texts = new NcTextCatalog({ language: 'it' })
    const at = { nowMs: NOW, timeZone: 'Europe/Rome' }
    expect(localizedDrainEstimate(texts, { etaDate: '2026-12-30' }, at)).toEqual({
      etaDay: '2026-12-30',
    })
    expect(localizedDrainEstimate(texts, { locationName: 'x' }, at)).toEqual({})
  })

  it('the moment it is made of is no variable of a template', () => {
    expect(Object.keys(said('it', NOW + 3 * HOUR).vars)).not.toContain('etaAtMs')
  })
})
