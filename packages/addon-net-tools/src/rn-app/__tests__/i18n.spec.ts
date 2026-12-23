import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EN, IT } from '../i18n/index.js'
import { NET_HOST_SYSTEMS } from '../net-schemas.js'
import { createTranslate } from '../i18n/translate.js'

const APP_DIR = join(__dirname, '..')
const SOURCES = readdirSync(APP_DIR)
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .map((f) => readFileSync(join(APP_DIR, f), 'utf8'))
  .join('\n')

describe('the catalogs', () => {
  it('Italian carries exactly the English keys', () => {
    expect(Object.keys(IT.strings).sort()).toEqual(Object.keys(EN.strings).sort())
  })
  it('every key the code asks for exists in English', () => {
    const used = new Set([...SOURCES.matchAll(/'(net\.[A-Za-z0-9_.]+)'/g)].map((m) => m[1]!))
    const missing = [...used].filter((k) => !(k in EN.strings))
    expect(missing).toEqual([])
    expect(used.size).toBeGreaterThan(100)
  })
  it('every host system has a name, because the label is built from its id', () => {
    for (const system of NET_HOST_SYSTEMS) expect(EN.strings[`net.system.${system}`]).toBeDefined()
  })
  it('no English string is left in the Italian catalog by copy, except words that are the same', () => {
    const same = Object.keys(EN.strings).filter((k) => EN.strings[k] === IT.strings[k])
    expect(same.length).toBeLessThan(25)
  })
  it('a count picks the singular or plural form, and a slot is filled', () => {
    const t = createTranslate(EN, EN)
    expect(t('net.hosts.subtitle', { count: 1 })).toBe('1 machine')
    expect(t('net.hosts.subtitle', { count: 3 })).toBe('3 machines')
    expect(t('net.host.removeTitle', { host: 'NAS' })).toBe('Delete NAS?')
    expect(t('net.nope')).toBe('net.nope')
  })
})
