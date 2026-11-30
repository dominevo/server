import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { nounStockWords, stockWordsSource } from '../lib/device-name-stock-words'

const ROOT = path.resolve(__dirname, '../..')

function catalog(lang: string): Record<string, string> {
  return JSON.parse(
    readFileSync(path.join(ROOT, 'packages/types/i18n/vocab', `${lang}.json`), 'utf8'),
  )
}

describe('device-name stock words', () => {
  it('carries the words of every locale under the noun phrase key', () => {
    const table = nounStockWords({ en: catalog('en'), it: catalog('it') })
    expect(table['vocab:noun.type.dishwasher']).toEqual(['Dishwasher', 'Lavastoviglie'])
    expect(table['vocab:noun.type.light.short']).toContain('Luce')
  })

  it('the generated file is the table of the shipped catalogs', () => {
    const file = readFileSync(
      path.join(
        ROOT,
        'packages/ui-library/src/composites/device-name/device-name-stock-words.generated.ts',
      ),
      'utf8',
    )
    expect(file).toBe(stockWordsSource(nounStockWords({ en: catalog('en'), it: catalog('it') })))
  })
})
