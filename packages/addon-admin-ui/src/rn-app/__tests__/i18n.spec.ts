import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EN, IT, translatorFor } from '../i18n/index.js'

const APP_DIR = join(__dirname, '..')
const SKIP = /(__tests__|[\\/]i18n$)/

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (SKIP.test(full)) return []
    if (entry.isDirectory()) return sources(full)
    return /\.tsx?$/.test(entry.name) ? [readFileSync(full, 'utf8')] : []
  })
}
const SOURCE = sources(APP_DIR).join('\n')
const SECTION_IDS = ['shell', 'home', 'devices', 'integrations', 'system', 'settings', 'form']
const KEY = new RegExp(`'((?:${SECTION_IDS.join('|')})\\.[A-Za-z0-9_.]+)'`, 'g')

function exists(key: string): boolean {
  return key in EN.strings || `${key}_one` in EN.strings
}

describe('the Admin app catalogs', () => {
  it('Italian carries exactly the English keys', () => {
    expect(Object.keys(IT.strings).sort()).toEqual(Object.keys(EN.strings).sort())
  })
  it('every key the code names exists in English', () => {
    const used = [...new Set([...SOURCE.matchAll(KEY)].map((m) => m[1] ?? ''))]
    expect(used.filter((k) => !exists(k))).toEqual([])
    expect(used.length).toBeGreaterThan(60)
  })
  it('every key belongs to a section: the prefix is what lets four people edit four files', () => {
    const stray = Object.keys(EN.strings).filter(
      (k) => !SECTION_IDS.includes(k.split('.')[0] ?? ''),
    )
    expect(stray).toEqual([])
  })
  it('every status a pill can show and every section in the bar has a name', () => {
    for (const status of ['online', 'degraded', 'failed', 'updating', 'offline', 'unknown']) {
      expect(EN.strings[`home.status.${status}`]).toBeDefined()
    }
    for (const id of ['home', 'devices', 'integrations', 'system'])
      expect(EN.strings[`shell.sections.${id}`]).toBeDefined()
  })
  it('a count picks its form, a slot is filled, an unknown language reads English', () => {
    const t = translatorFor('en')
    expect(t('home.overview.addonUpdatesPending', { count: 1 })).toBe('1 addon update is available')
    expect(t('home.overview.addonUpdatesPending', { count: 3 })).toBe(
      '3 addon updates are available',
    )
    expect(t('home.actions.restartTitle', { node: 'Garage' })).toBe('Restart Garage?')
    expect(translatorFor('it')('shell.retry')).toBe('Riprova')
    expect(translatorFor('xx')('shell.retry')).toBe('Retry')
    expect(t('home.nope')).toBe('home.nope')
  })
})
