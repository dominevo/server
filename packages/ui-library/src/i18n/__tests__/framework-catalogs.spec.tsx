import { afterEach, describe, expect, it } from 'vitest'
import { frameworkStoreLookup } from '@dominevo/types'
import { registerFrameworkCatalog, resetFrameworkCatalogsForTests } from '../framework-catalogs'

afterEach(() => {
  resetFrameworkCatalogsForTests()
})

describe('framework catalog store', () => {
  it('answers nothing before a catalog is registered (English is on the phrase)', () => {
    expect(frameworkStoreLookup('it')('caps', 'switch.on')).toBeUndefined()
  })

  it('answers a registered key of its own namespace and language only', () => {
    registerFrameworkCatalog('caps', 'it', { 'switch.on': 'Accendi' })
    const it_ = frameworkStoreLookup('it')
    expect(it_('caps', 'switch.on')).toBe('Accendi')
    expect(it_('vocab', 'switch.on')).toBeUndefined()
    expect(frameworkStoreLookup('fr')('caps', 'switch.on')).toBeUndefined()
  })

  it('files a regional tag under its language', () => {
    registerFrameworkCatalog('caps', 'it-IT', { 'switch.on': 'Accendi' })
    expect(frameworkStoreLookup('it')('caps', 'switch.on')).toBe('Accendi')
  })
})
