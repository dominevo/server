import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  frameworkLookupFor,
  registerFrameworkCatalog,
  resetFrameworkCatalogsForTests,
  useCatalogLookup,
} from '../framework-catalogs'

beforeEach(() => {
  document.documentElement.lang = 'en'
})
afterEach(() => {
  resetFrameworkCatalogsForTests()
  document.documentElement.lang = ''
})

describe('framework catalog store', () => {
  it('answers nothing before a catalog is registered (English is on the phrase)', () => {
    expect(frameworkLookupFor('it')('caps', 'switch.on')).toBeUndefined()
  })

  it('answers a registered key of its own namespace and language only', () => {
    registerFrameworkCatalog('caps', 'it', { 'switch.on': 'Accendi' })
    const it_ = frameworkLookupFor('it')
    expect(it_('caps', 'switch.on')).toBe('Accendi')
    expect(it_('vocab', 'switch.on')).toBeUndefined()
    expect(frameworkLookupFor('fr')('caps', 'switch.on')).toBeUndefined()
  })

  it('useCatalogLookup follows the page language and a late registration', () => {
    registerFrameworkCatalog('caps', 'it', { 'switch.on': 'Accendi' })
    const { result } = renderHook(() => useCatalogLookup())
    expect(result.current('caps', 'switch.on')).toBeUndefined()

    act(() => {
      document.documentElement.lang = 'it'
    })
    // the MutationObserver is async in jsdom: wait one microtask turn
    return Promise.resolve().then(() => {
      expect(result.current('caps', 'switch.on')).toBe('Accendi')
      act(() => registerFrameworkCatalog('caps', 'it', { 'switch.on': 'Attiva' }))
      expect(result.current('caps', 'switch.on')).toBe('Attiva')
    })
  })
})
