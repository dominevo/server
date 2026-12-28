/**
 * The fields of before abilities and Automatic are read in one place, the migration
 * (planning#1665): code that still asked one of them would read `undefined` and call it "no".
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..')
/** `provider-catalog.ts` reads the built-in table's own field, which the table's schema names. */
const ALLOWED = ['abilities/migrate.ts', 'catalog/provider-catalog.ts']
const OLD =
  /\b(allowCloud|cloudConsent|cloudDestination|acceptedDestinationId|answerHomeConsent)\b|(?<!defaultsForModel\(spec, model\))\.supportsVision\b|\bpolicy\.profileId\b/

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((name) => relative('.', name))
  .filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'))

describe('the old fields', () => {
  it('are read by the migration only', () => {
    expect(files.length).toBeGreaterThan(100)
    const found = files.filter((name) => OLD.test(readFileSync(join(SRC, name), 'utf8')))
    expect(found.filter((name) => !ALLOWED.includes(name))).toEqual([])
    expect(found).toContain('abilities/migrate.ts')
  })
})
