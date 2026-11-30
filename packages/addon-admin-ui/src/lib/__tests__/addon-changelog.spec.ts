import { describe, expect, it } from 'vitest'
import { compareVersions, entriesNewerThan, parseChangelog } from '../addon-changelog'

const FILE = [
  '# Changelog',
  'Intro line.',
  '## [1.3.0] - 2026-11-01',
  '- added x',
  '## v1.2.0',
  '- fixed y',
  '## 1.1.0-beta.1',
  '- tried z',
  '## 1.0.0',
  '- first',
].join('\n')

describe('parseChangelog', () => {
  it('splits at version headings and keeps the preamble apart', () => {
    const parsed = parseChangelog(FILE)
    expect(parsed.entries.map((e) => e.version)).toEqual([
      '1.3.0',
      '1.2.0',
      '1.1.0-beta.1',
      '1.0.0',
    ])
    expect(parsed.preamble).toContain('Intro line.')
    expect(parsed.entries[0]?.markdown).toContain('added x')
    expect(parsed.entries[0]?.markdown).not.toContain('fixed y')
  })

  it('returns no entries for a file without version headings', () => {
    expect(parseChangelog('just notes').entries).toEqual([])
  })
})

describe('compareVersions', () => {
  it('orders by number, not by text', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
  })

  it('puts a release after its own prerelease', () => {
    expect(compareVersions('1.1.0', '1.1.0-beta.1')).toBeGreaterThan(0)
    expect(compareVersions('1.1.0-beta.1', '1.1.0')).toBeLessThan(0)
  })
})

describe('entriesNewerThan', () => {
  it('keeps only the entries strictly newer than the installed version', () => {
    const entries = parseChangelog(FILE).entries
    expect(entriesNewerThan(entries, '1.2.0').map((e) => e.version)).toEqual(['1.3.0'])
    expect(entriesNewerThan(entries, '1.3.0')).toEqual([])
  })
})
