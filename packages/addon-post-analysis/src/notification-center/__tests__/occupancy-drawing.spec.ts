/** An occupancy change as it is sent: its words, its closed lines and what is drawn (planning#1627). */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  type NcDispatcherDeps,
  NcDispatcher,
  type NcSendInput,
  type NcTargetRef,
} from '../dispatcher.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { NcOutboxEntry, NcOutboxOccupancySubject, NcOutboxPayload } from '../outbox.js'
import type { NcRuleAiOutcome } from '../rule-ai-analyst.js'
import { NcTextCatalog, shippedNcTextCatalog } from '../text-catalog.js'

const AT = Date.UTC(2026, 0, 10, 18, 42)
const STILL = Buffer.from('still')

const TAKEN: NcOutboxOccupancySubject = {
  zone: 'Posto auto',
  className: 'vehicle',
  count: 2,
  capacity: 3,
  occupied: true,
  previousCount: 1,
  previousSinceMs: AT - 200 * 60_000,
}

const app: NcTargetRef = {
  id: 'phone',
  addonId: 'core-notifier',
  name: 'Phone',
  kind: 'dominevo-app',
  enabled: true,
  liveGrant: true,
  ownerUserId: 'u-ann',
}

const row = (payload: Partial<NcOutboxPayload> = {}): NcOutboxEntry => ({
  id: 'row-1',
  ruleId: 'rule-1',
  targetId: 'phone',
  recordKind: 'device-event',
  recordId: 'occ-1',
  deviceId: 7,
  status: 'pending',
  attempts: 0,
  createdAt: AT,
  updatedAt: AT,
  nextAttemptAt: AT,
  payload: {
    ruleName: 'Cars',
    delivery: 'device-event',
    priority: 3,
    media: 'best',
    subject: {
      deviceId: 7,
      className: 'vehicle',
      zones: [],
      timestamp: AT + 60_000,
      observedAt: AT,
      trackId: 't-1',
      occupancy: TAKEN,
    },
    ...payload,
  },
})

async function send(
  entry: NcOutboxEntry,
  {
    texts = shippedNcTextCatalog('it'),
    ai,
    timeZone,
  }: { texts?: NcTextCatalog; ai?: Partial<NcRuleAiOutcome>; timeZone?: string } = {},
) {
  const sends: NcSendInput[] = []
  const kept: string[] = []
  const logger: IScopedLogger = makeSilentLogger()
  const media: NcDispatcherDeps['getMediaForOwner'] = async () => [
    {
      kind: 'keyFrame',
      timestamp: AT,
      base64: STILL.toString('base64'),
      mediaId: 1,
      mimeType: 'image/jpeg',
      sizeBytes: STILL.byteLength,
    },
  ]
  const dispatcher = new NcDispatcher({
    logger,
    listTargets: async () => [app],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: media,
    getDeviceName: async () => 'Garden',
    ...(timeZone === undefined ? {} : { getTimeZone: () => timeZone }),
    deliveryIndex: new NcDeliveryIndex(() => AT),
    contents: {
      ensureContent: async (r, bytes) => {
        kept.push(bytes.toString('utf8'))
        return { ...r, ready: true }
      },
    },
    texts,
    ...(ai === undefined
      ? {}
      : { ruleAi: async () => ({ text: null, latencyMs: 1, images: 1, ...ai }) }),
    releaseCooldown: () => undefined,
    now: () => AT,
    sleep: async () => undefined,
  })
  await dispatcher.deliver(entry)
  const [sent] = sends
  if (sent === undefined) throw new Error('nothing was sent')
  return { ...sent.notification, drawn: kept.join('') }
}

const AI = { shape: 'occupancy', claimedCount: 2 } as const

describe('an occupancy change nobody worded', () => {
  it('is titled by the zone and its state; closed it is the two lines, opened the drawing', async () => {
    const sent = await send(row())
    expect(sent.title).toBe('Posto auto occupato')
    expect(sent.body).toBe('2 veicoli su 3, prima 1\nEra libero da 3 h 20 min')
    expect(sent.closed).toEqual({ title: 'Posto auto occupato', body: sent.body })
    for (const text of ['2 su 3', 'prima 1', '3 h 20', 'era libero']) {
      expect(sent.drawn).toContain(text)
    }
    expect(sent.drawn).not.toContain('verifica AI')
  })

  it('a row queued before these fields says what it holds', async () => {
    const { subject, ...rest } = row().payload
    const sent = await send(
      row({
        ...rest,
        subject: {
          ...subject,
          className: 'occupancy',
          occupancy: { count: 0, capacity: 1, occupied: false },
        },
      }),
    )
    expect(sent.title).toBe('Garden libero')
    expect(sent.body).toBe('0 oggetti su 1\nOra libero')
    expect(sent.drawn).not.toContain('prima')
  })

  it('draws the verdict of a model that answered, and closed still says its sentence', async () => {
    const sent = await send(row({ ai: AI }), {
      ai: {
        text: 'Confermato: 2. due auto',
        agreed: true,
        observedCount: 2,
        explanation: 'due auto',
      },
    })
    expect(sent.closed?.body).toBe(
      '2 veicoli su 3, prima 1\nEra libero da 3 h 20 min\nConfermato: 2. due auto',
    )
    expect(sent.drawn).toContain('verifica AI')
    expect(sent.drawn).toContain('due auto')
  })

  it('a model that gave no answer is no verdict', async () => {
    const sent = await send(row({ ai: AI }), { ai: { failure: 'timeout' } })
    expect(sent.drawn).toContain('2 su 3')
    expect(sent.drawn).not.toContain('verifica AI')
  })
})

describe('where it is', () => {
  const titled = (title: string, zone: string | undefined = 'Posto auto'): NcOutboxEntry => {
    const { subject } = row().payload
    const { zone: _zone, ...rest } = TAKEN
    return row({
      template: { title },
      subject: { ...subject, occupancy: { ...rest, ...(zone === '' ? {} : { zone }) } },
    })
  }

  it('leads the text when the title of the rule does not say it, and only then', async () => {
    const sent = await send(titled('Attenzione'))
    expect(sent.title).toBe('Attenzione')
    expect(sent.body).toBe('Posto auto \u00B7 2 veicoli su 3, prima 1\nEra libero da 3 h 20 min')
    expect(sent.closed?.body).toBe(sent.body)
    expect(sent.drawn).toContain('Posto auto \u00B7 Alle')
    for (const title of ['Stato: {{scope}}', 'Il posto auto cambia', '{{headline}}!']) {
      const told = await send(titled(title))
      expect(told.body).toMatch(/^2 veicoli su 3/)
      expect(told.drawn).not.toContain('Posto auto')
    }
  })

  it('is said once: words of the author that name it keep it out of the summary and the drawing', async () => {
    const worded = (body: string): NcOutboxEntry => row({ template: { title: 'Attenzione', body } })
    const summary = await send(worded('{{scope}}: {{occupancySummary}}'))
    expect(summary.body).toMatch(/^Posto auto: 2 veicoli su 3/)
    expect((await send(worded('{{scope}} cambia'))).drawn).not.toContain('Posto auto')
    expect((await send(worded('Qualcosa cambia'))).drawn).toContain('Posto auto \u00B7 Alle')
    // Nothing left for the figures: the list of the changes says it.
    const { subject } = row().payload
    const { previousSinceMs: _since, ...rest } = TAKEN
    const recentChanges = [AT, AT - 60_000].map((atMs) => ({ atMs, occupied: true, count: 2 }))
    const changes = await send(
      row({
        template: { title: 'Attenzione', body: 'Sono {{count}}' },
        subject: { ...subject, occupancy: { ...rest, recentChanges } },
      }),
    )
    expect(changes.drawn).toContain('Posto auto \u00B7 Ultimi cambi')
  })

  it('is the camera for a rule that watches no zone', async () => {
    const sent = await send(titled('Attenzione', ''))
    expect(sent.body).toMatch(/^Garden \u00B7 2 veicoli/)
    expect(sent.drawn).toContain('Garden \u00B7 Alle')
    expect((await send(titled('Da {{device}}', ''))).body).toMatch(/^2 veicoli/)
  })
})

describe('the hours drawn', () => {
  it('are those of the site, whatever zone the hub runs in', async () => {
    const tokyo = await send(row(), { timeZone: 'Asia/Tokyo' })
    expect(tokyo.drawn).toContain('Alle 03:42')
    expect(tokyo.drawn).toContain('dalle 00:22')
    const nome = await send(row(), { timeZone: 'America/Nome' })
    expect(nome.drawn).toContain('Alle 09:42')
  })
})

describe('the words of the author win (D1230)', () => {
  it('they are the body, and the drawing leaves out what they say', async () => {
    const sent = await send(row({ template: { body: 'Ci sono {{count}} auto' } }))
    expect(sent.body).toBe('Ci sono 2 auto')
    expect(sent.closed).toBeUndefined()
    expect(sent.drawn).not.toContain('2 su 3')
    expect(sent.drawn).toContain('era libero')
  })

  it('so does a text of the catalog the operator worded', async () => {
    const texts = new NcTextCatalog({
      language: 'it',
      overrides: { it: { 'occupancy.body': '{{scope}} {{op}} ({{count}}/{{capacity}})' } },
    })
    const sent = await send(row(), { texts })
    expect(sent.body).toBe('Posto auto occupata (2/3)')
    expect(sent.closed).toBeUndefined()
    expect(sent.drawn).not.toContain('2 su 3')
  })

  it('words that hold the summary among others are sent without the drawing', async () => {
    const sent = await send(row({ template: { body: 'Attenzione: {{occupancySummary}}' } }))
    expect(sent.body).toContain('Attenzione: 2 veicoli su 3')
    expect(sent.drawn).toBe('')
  })
})
