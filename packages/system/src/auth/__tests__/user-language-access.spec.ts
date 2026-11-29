import type { Locale } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createUserLanguageAccess, type UserLanguageSource } from '../user-language-access.js'

function source(initial: Record<string, Locale | undefined>): UserLanguageSource & {
  readonly reads: string[]
} {
  const stored = new Map<string, Locale | undefined>(Object.entries(initial))
  const reads: string[] = []
  return {
    reads,
    findById: async (id) => {
      reads.push(id)
      return stored.has(id) ? { id, language: stored.get(id) } : null
    },
    setLanguage: async (id, language) => {
      if (!stored.has(id)) throw new Error('not found')
      stored.set(id, language ?? undefined)
    },
  }
}

describe('profile language access', () => {
  it('reads the stored language once, then from memory', async () => {
    const src = source({ u1: 'it' })
    const access = createUserLanguageAccess(src)
    expect(await access.get('u1')).toBe('it')
    expect(await access.get('u1')).toBe('it')
    expect(src.reads).toEqual(['u1'])
  })

  it('answers undefined for a user with no choice and for an unknown user', async () => {
    const src = source({ u1: undefined })
    const access = createUserLanguageAccess(src)
    expect(await access.get('u1')).toBeUndefined()
    expect(await access.get('ghost')).toBeUndefined()
    expect(await access.get('ghost')).toBeUndefined()
    expect(src.reads.filter((id) => id === 'ghost')).toEqual(['ghost'])
  })

  it('a write is visible to the next read without another store read', async () => {
    const src = source({ u1: undefined })
    const access = createUserLanguageAccess(src)
    expect(await access.get('u1')).toBeUndefined()
    await access.set('u1', 'it')
    expect(await access.get('u1')).toBe('it')
    expect(src.reads).toEqual(['u1'])
    await access.set('u1', null)
    expect(await access.get('u1')).toBeUndefined()
  })

  it('a refused write leaves the cache alone', async () => {
    const access = createUserLanguageAccess(source({ u1: 'it' }))
    expect(await access.get('u1')).toBe('it')
    await expect(access.set('ghost', 'en')).rejects.toThrow()
    expect(await access.get('u1')).toBe('it')
  })
})
