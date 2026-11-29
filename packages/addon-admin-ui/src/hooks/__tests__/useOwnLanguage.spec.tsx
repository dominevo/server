// @vitest-environment jsdom
/**
 * `useApplyUiLanguage` switches i18next live from `auth.me`: the profile beats
 * the browser, Automatic (no profile language) follows the browser.
 */
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'

let me: { data: { language?: string } | null | undefined }

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    trpc: {
      useUtils: () => ({ auth: { me: { invalidate: vi.fn() } } }),
      auth: {
        me: { useQuery: () => me },
        setOwnLanguage: {
          useMutation: () => ({ isPending: false, error: null, mutateAsync: vi.fn() }),
        },
      },
    },
  }
})

import { useApplyUiLanguage } from '../useOwnLanguage'

function browserIs(tag: string): void {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(tag)
}

beforeEach(async () => {
  vi.restoreAllMocks()
  await i18n.changeLanguage('en')
})

describe('useApplyUiLanguage', () => {
  it('applies the profile language over the browser, without a reload', async () => {
    browserIs('en-US')
    me = { data: { language: 'it' } }
    renderHook(() => useApplyUiLanguage())
    await waitFor(() => expect(i18n.language).toBe('it'))
  })

  it('follows the browser when the profile language is unset', async () => {
    browserIs('it-IT')
    me = { data: {} }
    renderHook(() => useApplyUiLanguage())
    await waitFor(() => expect(i18n.language).toBe('it'))
  })

  it('changes nothing until auth.me has answered', () => {
    browserIs('it-IT')
    me = { data: undefined }
    renderHook(() => useApplyUiLanguage())
    expect(i18n.language).toBe('en')
  })
})
