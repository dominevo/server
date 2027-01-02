/**
 * The id of a page, a section or a widget is made on every engine the dashboards run on: a
 * browser, and a phone's engine, which has no `crypto` global at all.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { newId } from '../new-id'

const ID = /^[0-9a-z]{12}$/

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a new id', () => {
  it('is twelve letters and digits, and no two are alike', () => {
    const made = Array.from({ length: 200 }, () => newId())
    for (const id of made) expect(id).toMatch(ID)
    expect(new Set(made).size).toBe(made.length)
  })

  it('is made where the engine has no crypto at all, as on a phone', () => {
    vi.stubGlobal('crypto', undefined)
    const made = Array.from({ length: 200 }, () => newId())
    for (const id of made) expect(id).toMatch(ID)
    expect(new Set(made).size).toBe(made.length)
  })

  it('is made where crypto cannot fill bytes', () => {
    vi.stubGlobal('crypto', {})
    expect(newId()).toMatch(ID)
  })

  it('takes its bytes from the engine where it offers them', () => {
    const fill = vi.fn((bytes: Uint8Array) => bytes.fill(37))
    vi.stubGlobal('crypto', { getRandomValues: fill })
    expect(newId()).toBe('1'.repeat(12))
    expect(fill).toHaveBeenCalledTimes(1)
  })
})
