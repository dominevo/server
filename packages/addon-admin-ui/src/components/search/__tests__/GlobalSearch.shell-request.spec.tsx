/**
 * GlobalSearch asked by the shell (D1096): while framed the box floats and is
 * absent until a `search` request arrives, which opens it with the shell's text.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { GlobalSearch } from '../GlobalSearch'

const settingsIndexSpy = vi.hoisted(() =>
  vi.fn<(input: unknown, opts?: { enabled?: boolean }) => void>(),
)

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  const idle = () => ({ data: undefined, isLoading: false })
  return {
    ...actual,
    useDeviceManagerListAll: idle,
    useIntegrationsList: idle,
    useIntegrationsGetAvailableTypes: idle,
    useActionsList: idle,
    useAddonSettingsListSettingsIndex: (input: unknown, opts?: { enabled?: boolean }) => {
      settingsIndexSpy(input, opts)
      return { data: undefined, isLoading: false, isError: false }
    },
    useCoreBlocksList: idle,
    useCoreBlocksListCompositions: idle,
    useSchedulersList: idle,
    useTemplateList: idle,
    useSearchFieldHotkey: () => undefined,
  }
})

function mount(request: { id: number; query: string } | null, includeSettings = false) {
  return render(
    <MemoryRouter>
      <GlobalSearch
        floating
        compact={false}
        navSections={[]}
        addonPages={[]}
        request={request}
        includeSettings={includeSettings}
      />
    </MemoryRouter>,
  )
}

describe('GlobalSearch floating for the shell', () => {
  it('renders nothing until the shell asks for a search', () => {
    mount(null)
    expect(screen.queryByPlaceholderText(/search/i)).toBeNull()
  })

  it('opens with the requested text', () => {
    mount({ id: 1, query: 'garage' })
    expect(screen.getByPlaceholderText(/search/i)).toHaveProperty('value', 'garage')
  })

  it('asks the settings index only for an admin shell', () => {
    settingsIndexSpy.mockClear()
    mount({ id: 1, query: 'garage' }, false)
    expect(settingsIndexSpy.mock.calls.every(([, opts]) => opts?.enabled === false)).toBe(true)
    settingsIndexSpy.mockClear()
    mount({ id: 2, query: 'garage' }, true)
    expect(settingsIndexSpy.mock.calls.some(([, opts]) => opts?.enabled === true)).toBe(true)
  })
})
