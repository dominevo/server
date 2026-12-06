// @vitest-environment jsdom
/**
 * System → Addons: tabs `installed` (default) and `settings` (the cluster-wide addon
 * settings, formerly its own page at /system/addon-settings).
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../AddonsInstalled', () => ({
  AddonsInstalledPage: () => <p>installed-content</p>,
}))
vi.mock('../AddonSettings', () => ({
  AddonSettingsPage: () => <p>addon-settings-content</p>,
}))

import { AddonsPage } from '../Addons'

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AddonsPage />
    </MemoryRouter>,
  )
}

describe('Addons tabs', () => {
  it('opens on the installed addons', () => {
    renderAt('/system/addons')
    expect(screen.getByText('installed-content')).toBeTruthy()
  })

  it('?tab=settings shows the addon settings', () => {
    renderAt('/system/addons?tab=settings')
    expect(screen.getByText('addon-settings-content')).toBeTruthy()
    expect(screen.queryByText('installed-content')).toBeNull()
  })

  it('offers both tabs', () => {
    renderAt('/system/addons?tab=settings')
    expect(screen.getByRole('tab', { name: 'Installed' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeTruthy()
  })
})
