/**
 * An addon event's label is a key in the ADDON's own namespace (D863). It is frozen
 * at intake beside its English and worded at delivery from the installed addon's
 * `i18n/<lang>.json`; a missing key, file or language reads as the English.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createEvent, EventCategory, type AddonEventKind } from '@dominevo/types'
import { installedCatalogLookup, resetInstalledAddonCatalogsForTests } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildTemplateVars } from '../dispatcher.js'
import { incomingFromSystemEvent } from '../event-intake.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NcTextCatalog } from '../text-catalog.js'
import { localizedEventLabelParam } from '../keyed-label-params.js'

const KIND: AddonEventKind = {
  kind: 'download-started',
  label: { key: 'series-scraper:events.download-started', en: 'Episode download started' },
  group: 'addons',
  noise: false,
  payload: { type: 'object', properties: {} },
}

function frozenParams(): Record<string, string> {
  const event = createEvent(
    EventCategory.AddonEvent,
    { type: 'addon', id: 'series-scraper', addonId: 'series-scraper' },
    { kind: 'download-started', payload: {}, label: KIND.label, noise: false },
  )
  const incoming = incomingFromSystemEvent(
    event,
    () => undefined,
    () => KIND,
  )
  const params = incoming?.subject.systemEvent?.textParams
  if (params === undefined) throw new Error('no params')
  return { ...params }
}

let addonsDir: string
beforeEach(() => {
  resetInstalledAddonCatalogsForTests()
  addonsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-addons-'))
  const i18n = path.join(addonsDir, '@dominevo', 'addon-series-scraper', 'i18n')
  fs.mkdirSync(i18n, { recursive: true })
  fs.writeFileSync(
    path.join(i18n, 'it.json'),
    JSON.stringify({ 'events.download-started': 'Download episodio avviato' }),
  )
})
afterEach(() => fs.rmSync(addonsDir, { recursive: true, force: true }))

describe('addon event label at delivery', () => {
  it('freezes the label key beside the English', () => {
    expect(frozenParams()).toMatchObject({
      eventLabel: 'Episode download started',
      eventLabelKey: 'series-scraper:events.download-started',
    })
  })

  it('renders Italian for an it recipient from the installed addon catalog', () => {
    const out = localizedEventLabelParam(frozenParams(), installedCatalogLookup('it', addonsDir))
    expect(out).toEqual({ eventLabel: 'Download episodio avviato' })
  })

  it('keeps English when the language has no catalog', () => {
    const out = localizedEventLabelParam(frozenParams(), installedCatalogLookup('en', addonsDir))
    expect(out).toEqual({ eventLabel: 'Episode download started' })
  })

  it('keeps English when the key is missing from the catalog', () => {
    const params = { ...frozenParams(), eventLabelKey: 'series-scraper:events.nope' }
    const out = localizedEventLabelParam(params, installedCatalogLookup('it', addonsDir))
    expect(out).toEqual({ eventLabel: 'Episode download started' })
  })

  it('keeps English when the addon is not installed', () => {
    const out = localizedEventLabelParam(
      frozenParams(),
      installedCatalogLookup('it', path.join(addonsDir, 'empty')),
    )
    expect(out).toEqual({ eventLabel: 'Episode download started' })
  })
})

function deliveredEntry(): NcOutboxEntry {
  const incoming = incomingFromSystemEvent(
    createEvent(
      EventCategory.AddonEvent,
      { type: 'addon', id: 'series-scraper', addonId: 'series-scraper' },
      { kind: 'download-started', payload: {}, label: KIND.label, noise: false },
    ),
    () => undefined,
    () => KIND,
  )
  const systemEvent = incoming?.subject.systemEvent
  if (systemEvent === undefined) throw new Error('no system event')
  return {
    id: 'r:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 9,
    recordKind: 'system-event',
    recordId: 'ev',
    trackId: 'x',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'Addon events',
      delivery: 'system-event',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: 9,
        className: 'system',
        zones: [],
        timestamp: 1,
        systemEvent,
      },
    },
  }
}

describe('addon event label through the delivery template vars', () => {
  const saved = process.env['DOMINEVO_ADDONS_DIR']
  afterEach(() => {
    if (saved === undefined) delete process.env['DOMINEVO_ADDONS_DIR']
    else process.env['DOMINEVO_ADDONS_DIR'] = saved
  })

  it('words {{eventLabel}} in Italian for an it recipient and in English for en', () => {
    process.env['DOMINEVO_ADDONS_DIR'] = addonsDir
    const vars = (language: 'en' | 'it') =>
      buildTemplateVars(new NcTextCatalog({ language }), deliveredEntry(), 'Device', [], 'UTC')
    expect(vars('it')['eventLabel']).toBe('Download episodio avviato')
    expect(vars('en')['eventLabel']).toBe('Episode download started')
  })
})
