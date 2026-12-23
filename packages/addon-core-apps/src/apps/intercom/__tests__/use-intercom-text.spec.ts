// @vitest-environment jsdom
/** The app's sentences come from its own catalogues: only its own keys, one module constant, both languages complete. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { INTERCOM_CATALOGS, useIntercomText } from '../use-intercom-text.js'

const seen = vi.hoisted((): { catalogs: unknown[] } => ({ catalogs: [] }))
vi.mock('../kit-parts.js', () => ({
  useKitCatalog: (catalogs: unknown) => {
    seen.catalogs.push(catalogs)
    return (key: string): string => `t:${key}`
  },
}))

const italian = INTERCOM_CATALOGS['it'] ?? {}

describe('useIntercomText', () => {
  it('hands the kit the same catalogues object on every render', () => {
    const { result, rerender } = renderHook(() => useIntercomText())
    rerender()
    expect(result.current('v2.intercom.title')).toBe('t:v2.intercom.title')
    expect(seen.catalogs.length).toBeGreaterThan(1)
    expect(new Set(seen.catalogs).size).toBe(1)
    expect(seen.catalogs[0]).toBe(INTERCOM_CATALOGS)
  })

  it('carries only the intercom sentences, English and Italian with the same keys', () => {
    const keys = Object.keys(INTERCOM_CATALOGS.en).sort()
    expect(keys.length).toBeGreaterThan(20)
    expect(keys.every((key) => key.startsWith('v2.intercom.'))).toBe(true)
    expect(Object.keys(italian).sort()).toEqual(keys)
  })

  it('has no empty sentence and every {{slot}} of English in the Italian one', () => {
    const slots = (text: string): string[] =>
      [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '').sort()
    for (const [key, text] of Object.entries(INTERCOM_CATALOGS.en)) {
      expect(text.trim(), key).not.toBe('')
      expect(italian[key]?.trim(), key).toBeTruthy()
      expect(slots(italian[key] ?? ''), key).toEqual(slots(text))
    }
  })

  it('keeps the wording of the viewer screen it replaces', () => {
    expect(INTERCOM_CATALOGS.en['v2.intercom.holdToTalk']).toBe('Hold to talk')
    expect(INTERCOM_CATALOGS.en['v2.intercom.talkingTo']).toBe('Talking to {{name}}')
    expect(italian['v2.intercom.holdToTalk']).toBe('Tieni premuto per parlare')
    expect(italian['v2.intercom.title']).toBe('Interfono')
  })

  it('has every key the screens write, in both languages', () => {
    const dir = join(__dirname, '..')
    const written = new Set<string>()
    for (const file of readdirSync(dir).filter((name) => /\.tsx?$/.test(name))) {
      for (const match of readFileSync(join(dir, file), 'utf8').matchAll(
        /'(v2\.intercom\.[\w.-]+)'/g,
      ))
        written.add(match[1] ?? '')
    }
    expect(written.size).toBeGreaterThan(20)
    const missing = [...written].filter(
      (key) => INTERCOM_CATALOGS.en[key] === undefined || italian[key] === undefined,
    )
    expect(missing).toEqual([])
  })
})
