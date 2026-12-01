import * as fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { vocabCatalogEnglish, vocabEnglish } from '../lib/vocab-catalog-english.ts'

const ROOT = path.resolve(import.meta.dirname, '../..')

describe('vocabEnglish', () => {
  it('is exactly what vocab/en.json holds (no hand edit, no stale file)', () => {
    const file: unknown = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'packages/types/i18n/vocab/en.json'), 'utf8'),
    )
    expect(file).toEqual(vocabCatalogEnglish(ROOT))
  })

  it('holds the hero texts as well as the dictionaries', () => {
    const all = vocabCatalogEnglish(ROOT)
    expect(Object.keys(all).some((key) => key.startsWith('hero.'))).toBe(true)
    for (const key of Object.keys(vocabEnglish())) expect(all).toHaveProperty(key)
  })

  it('refuses one key with two English texts', () => {
    const a = { x: { key: 'vocab:a.b', en: 'One' } }
    const b = { y: { key: 'vocab:a.b', en: 'Two' } }
    expect(() => vocabEnglish([a, b])).toThrow(/two English/)
  })

  it('refuses a phrase outside the vocab namespace', () => {
    expect(() => vocabEnglish([{ x: { key: 'caps:a.b', en: 'One' } }])).toThrow(/namespace/)
  })
})
