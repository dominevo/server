import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { reportDroppedTranslations } from '../hero-catalog-report.js'

function recording(into: string[]): IScopedLogger {
  const line = (message: string): void => {
    into.push(message)
  }
  const self: IScopedLogger = {
    debug: line,
    info: line,
    warn: line,
    error: line,
    child: () => self,
    withTags: () => self,
  }
  return self
}

describe('refused framework translations are reported', () => {
  it('logs one line per language with the count and the first keys', () => {
    const lines: string[] = []
    const dropped = Array.from({ length: 7 }, (_, i) => ({ key: `hero.k${i}`, reason: 'stale' }))
    reportDroppedTranslations(recording(lines), ['it'], () => dropped)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('it: 7 translation(s) refused')
    expect(lines[0]).toContain('hero.k0 (stale)')
    expect(lines[0]).toContain('hero.k4 (stale)')
    expect(lines[0]).not.toContain('hero.k5')
  })

  it('says nothing when nothing was refused', () => {
    const lines: string[] = []
    reportDroppedTranslations(recording(lines), ['it'], () => [])
    expect(lines).toEqual([])
  })
})
