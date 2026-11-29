/**
 * The language picker offers Automatic plus each shipped locale by its own name,
 * and writes through `useOwnLanguage`: `null` for Automatic.
 */
import { selectOption, selectOptionLabels } from '@dominevo/ui-library/testing'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnLanguageState } from '../../../hooks/useOwnLanguage'
import i18n from '../../../i18n'

let state: OwnLanguageState
const setLanguage = vi.fn()

vi.mock('../../../hooks/useOwnLanguage', () => ({ useOwnLanguage: () => state }))

import { LanguageSelect } from '../LanguageSelect'

beforeEach(async () => {
  await i18n.changeLanguage('en')
  setLanguage.mockReset()
  setLanguage.mockResolvedValue(undefined)
  state = { language: 'it', saving: false, error: null, setLanguage }
})

describe('LanguageSelect', () => {
  it('offers Automatic plus each shipped locale by its native name', () => {
    render(<LanguageSelect />)
    expect(selectOptionLabels(screen.getByLabelText('Language'))).toEqual([
      'Automatic (browser)',
      'English',
      'Italiano',
    ])
  })

  it('saves null for Automatic (browser)', () => {
    render(<LanguageSelect />)
    selectOption(screen.getByLabelText('Language'), 'auto')
    expect(setLanguage).toHaveBeenCalledWith(null)
  })

  it('saves the locale code for a language by its native name', () => {
    state = { ...state, language: null }
    render(<LanguageSelect />)
    selectOption(screen.getByLabelText('Language'), 'it')
    expect(setLanguage).toHaveBeenCalledWith('it')
  })
})
