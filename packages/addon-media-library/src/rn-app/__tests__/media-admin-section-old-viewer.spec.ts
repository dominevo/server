// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  vi.doUnmock('@dominevo/viewer-kit')
  vi.resetModules()
})

describe('the Media settings on a viewer without the settings-form kit exports', () => {
  it('shows an admin their own settings without tabs, and does not throw', async () => {
    vi.resetModules()
    vi.doMock('@dominevo/viewer-kit', async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      SettingsSchemaForm: undefined,
      useKitIsAdmin: undefined,
    }))
    const { HAS_ADMIN_KIT } = await import('../MediaAdminSection.js')
    const { MediaSettingsBody } = await import('../MediaSettingsScreen.js')
    expect(HAS_ADMIN_KIT).toBe(false)
    const view = mountScreen(createElement(MediaSettingsBody), {}, (h) => {
      h.isAdmin = true
    })
    expect(view.getByText('Subtitle size')).toBeTruthy()
    expect(view.queryAllByRole('tab')).toEqual([])
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
  })
})
