// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup } from '@testing-library/react'
import { hasAdminKit } from '../media-admin-kit.js'
import { HAS_ADMIN_KIT, MediaAdminSection } from '../MediaAdminSection.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

describe('hasAdminKit', () => {
  it('needs both kit exports', () => {
    expect(hasAdminKit({})).toBe(false)
    expect(hasAdminKit({ useKitIsAdmin: () => true })).toBe(false)
    expect(hasAdminKit({ SettingsSchemaForm: () => null })).toBe(false)
    expect(hasAdminKit({ SettingsSchemaForm: () => null, useKitIsAdmin: () => true })).toBe(true)
  })
})

describe('MediaAdminSection', () => {
  it('finds the kit in the test host', () => {
    expect(HAS_ADMIN_KIT).toBe(true)
  })

  it('renders the media-library cluster settings for an admin', () => {
    const view = mountScreen(createElement(MediaAdminSection), {}, (h) => {
      h.isAdmin = true
    })
    const form = view.getByTestId('settings-schema-form')
    expect(form.getAttribute('data-addon')).toBe('media-library')
    expect(form.getAttribute('data-cap')).toBe('media-library')
    expect(form.getAttribute('data-scope')).toBe('cluster')
    expect(view.getByText('Administration')).toBeTruthy()
  })

  it('renders nothing for a user the hub does not call an admin', () => {
    const view = mountScreen(createElement(MediaAdminSection))
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
    expect(view.queryByText('Administration')).toBeNull()
  })
})
