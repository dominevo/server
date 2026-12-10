/**
 * VersionPicker — same-version reinstall from npm (Task 9).
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let mockVersions: Array<{
  version: string
  publishedAt: string
  distTags: string[]
  deprecated?: string | boolean
}> = []

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useAddonsGetVersions: () => ({ data: mockVersions, isLoading: false }),
    formatLocaleDate: (value: number) => new Date(value).toLocaleDateString('en'),
  }
})

import { VersionPicker } from '../VersionPicker'

describe('VersionPicker same-version reinstall', () => {
  beforeEach(() => {
    mockVersions = [
      { version: '1.0.0', publishedAt: '2026-05-01', distTags: ['latest'], deprecated: false },
      { version: '0.9.0', publishedAt: '2026-04-01', distTags: [], deprecated: false },
    ]
  })

  it('current npm-sourced row offers Re-install and calls onInstall with that version', () => {
    const onInstall = vi.fn()
    render(
      <VersionPicker
        packageName="@dominevo/addon-a"
        currentVersion="1.0.0"
        installSource="npm"
        onInstall={onInstall}
        onClose={vi.fn()}
      />,
    )

    const reinstall = screen.getByTitle('Re-install 1.0.0 from npm')
    expect(reinstall).toBeTruthy()
    fireEvent.click(reinstall)
    expect(onInstall).toHaveBeenCalledWith('1.0.0')
  })

  it('current row with absent installSource still offers Re-install (registry default)', () => {
    const onInstall = vi.fn()
    render(
      <VersionPicker
        packageName="@dominevo/addon-a"
        currentVersion="1.0.0"
        onInstall={onInstall}
        onClose={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTitle('Re-install 1.0.0 from npm'))
    expect(onInstall).toHaveBeenCalledWith('1.0.0')
  })

  it('hides deprecated versions until the operator asks for older ones', () => {
    mockVersions = [
      { version: '2.0.0', publishedAt: '2026-10-01', distTags: ['latest'], deprecated: false },
      {
        version: '1.0.0',
        publishedAt: '2026-01-01',
        distTags: [],
        deprecated: 'please use latest',
      },
    ]
    render(
      <VersionPicker
        packageName="@dominevo/addon-a"
        currentVersion="2.0.0"
        onInstall={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.queryByText('1.0.0')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /show older versions/i }))
    expect(screen.getByText('1.0.0')).toBeTruthy()
    expect(screen.getByText('deprecated')).toBeTruthy()
  })

  it('install mode: a click on the row does not install, the install control does', () => {
    const onInstall = vi.fn()
    render(
      <VersionPicker
        packageName="@dominevo/x"
        currentVersion="1.0.0"
        installSource="npm"
        onInstall={onInstall}
        onClose={() => undefined}
      />,
    )
    const row = document.querySelector('[data-value="1.0.0"]')
    if (row === null) throw new Error('row missing')
    fireEvent.click(row)
    expect(onInstall).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTitle('Re-install 1.0.0 from npm'))
    expect(onInstall).toHaveBeenCalledTimes(1)
    expect(onInstall).toHaveBeenCalledWith('1.0.0')
  })

  it('in selection mode a row selects the version and installs nothing', () => {
    const onInstall = vi.fn()
    const onSelect = vi.fn()
    render(
      <VersionPicker
        packageName="@dominevo/addon-a"
        currentVersion="0.9.0"
        selectedVersion="1.0.0"
        onSelect={onSelect}
        onInstall={onInstall}
        onClose={vi.fn()}
      />,
    )
    const selected = document.querySelector('[data-value="1.0.0"]')
    expect(selected?.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(document.querySelector('[data-value="0.9.0"]') as Element)
    expect(onSelect).toHaveBeenCalledWith('0.9.0')
    expect(onInstall).not.toHaveBeenCalled()
  })
})
