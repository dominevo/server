import { describe, expect, it } from 'vitest'
import {
  formatSize,
  isEntryName,
  joinPath,
  parentOf,
  pathSegments,
  shortFingerprint,
} from '../format.js'

describe('formatSize', () => {
  it('keeps an unknown size unknown instead of printing zero', () => {
    expect(formatSize(null)).toBeNull()
    expect(formatSize(0)).toBe('0 B')
  })

  it('scales by 1024 and drops a trailing .0', () => {
    expect(formatSize(1023)).toBe('1023 B')
    expect(formatSize(4096)).toBe('4 KB')
    expect(formatSize(2.4 * 1024 * 1024)).toBe('2.4 MB')
    expect(formatSize(150 * 1024 * 1024)).toBe('150 MB')
  })
})

describe('share paths', () => {
  it('splits, joins and climbs without empty segments', () => {
    expect(pathSegments('/archive//2026/')).toEqual(['archive', '2026'])
    expect(joinPath('', 'a.txt')).toBe('a.txt')
    expect(joinPath('archive/2026/', 'a.txt')).toBe('archive/2026/a.txt')
    expect(parentOf('archive/2026')).toBe('archive')
    expect(parentOf('archive')).toBe('')
  })

  it('refuses a name that would leave the folder', () => {
    expect(isEntryName('notes.txt')).toBe(true)
    expect(isEntryName('  ')).toBe(false)
    expect(isEntryName('..')).toBe(false)
    expect(isEntryName('a/b')).toBe(false)
  })
})

describe('shortFingerprint', () => {
  it('keeps both ends of a long fingerprint and a short one whole', () => {
    expect(shortFingerprint('SHA256:short')).toBe('SHA256:short')
    const full = 'SHA256:P1wGx8RdN4aVq6TzC0mLs3YhJ7bUe5fK2oIiXnEjMtA'
    expect(shortFingerprint(full)).toBe('SHA256:P1wGx8Rd…nEjMtA')
  })
})
