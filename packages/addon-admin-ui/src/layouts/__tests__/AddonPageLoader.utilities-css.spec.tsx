/**
 * A page from a STANDALONE repository ships a utilities-only stylesheet the
 * host loads before mounting it (D1116); a page of a package the admin-ui
 * Tailwind build scans stays on D747 and loads nothing.
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import '../../i18n'

const pagesQuery = vi.hoisted(() => ({ current: { data: undefined as unknown } }))
const loadRemote = vi.hoisted(() => vi.fn())

vi.mock('@module-federation/runtime', () => ({
  registerRemotes: vi.fn(),
  getInstance: () => undefined,
  loadRemote,
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useAddonPagesListPages: () => ({ ...pagesQuery.current, isError: false, error: null }),
    useSystem: () => ({ trpcClient: {} }),
    ensureMfHostInit: vi.fn(),
  }
})

import { AddonPageLoader } from '../AddonPageLoader'
import { resetUtilitiesCssForTests, UTILITIES_CSS_TIMEOUT_MS } from '../addon-page-utilities-css'

function pageOf(addonId: string, withCss: boolean) {
  const remoteName = `addon_${addonId.replaceAll('-', '_')}_page`
  return {
    addonId,
    bundleUrl: `/api/addon-pages/${addonId}/remoteEntry.js?v=1`,
    ...(withCss ? { utilitiesCssUrl: `/api/addon-pages/${addonId}/page.utilities.css?v=2` } : {}),
    page: {
      id: 'main',
      label: 'Main',
      icon: 'box',
      path: `/addon/${addonId}`,
      remoteName,
      bundle: 'remoteEntry.js',
    },
  }
}

function renderPage(addonId: string) {
  return render(
    <MemoryRouter initialEntries={[`/addon/${addonId}`]}>
      <Routes>
        <Route path="/addon/:pagePath" element={<AddonPageLoader />} />
      </Routes>
    </MemoryRouter>,
  )
}

const links = () => document.head.querySelectorAll('link[rel="stylesheet"][data-addon-page-css]')

describe('AddonPageLoader utilities stylesheet', () => {
  beforeEach(() => {
    resetUtilitiesCssForTests()
    loadRemote.mockReset()
    loadRemote.mockResolvedValue({ default: () => <div data-testid="remote-page" /> })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('injects the link once for an unscanned package and mounts only after it loads', async () => {
    pagesQuery.current = { data: [pageOf('standalone-x', true)] }
    renderPage('standalone-x')
    expect(links()).toHaveLength(1)
    expect(links()[0]?.getAttribute('href')).toContain(
      '/api/addon-pages/standalone-x/page.utilities.css',
    )
    // The stylesheet has not answered: the page has not been requested nor mounted.
    expect(loadRemote).not.toHaveBeenCalled()
    expect(screen.queryByTestId('remote-page')).toBeNull()

    await act(async () => {
      links()[0]?.dispatchEvent(new Event('load'))
    })
    expect(await screen.findByTestId('remote-page')).toBeTruthy()
    expect(loadRemote).toHaveBeenCalledTimes(1)

    // A second visit to the same package adds no second link.
    renderPage('standalone-x')
    expect(links()).toHaveLength(1)
  })

  it('loads nothing for a package the host build scans (D747)', async () => {
    pagesQuery.current = { data: [pageOf('model-studio', true)] }
    renderPage('model-studio')
    expect(links()).toHaveLength(0)
    expect(await screen.findByTestId('remote-page')).toBeTruthy()
  })

  it('loads nothing for a page that declares no stylesheet', async () => {
    pagesQuery.current = { data: [pageOf('standalone-y', false)] }
    renderPage('standalone-y')
    expect(links()).toHaveLength(0)
    expect(await screen.findByTestId('remote-page')).toBeTruthy()
  })

  it('mounts anyway, and says so, when the stylesheet fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    pagesQuery.current = { data: [pageOf('standalone-z', true)] }
    renderPage('standalone-z')
    await act(async () => {
      links()[0]?.dispatchEvent(new Event('error'))
    })
    expect(await screen.findByTestId('remote-page')).toBeTruthy()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('failed to load')
  })

  it('mounts anyway when the stylesheet never answers', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    pagesQuery.current = { data: [pageOf('standalone-w', true)] }
    renderPage('standalone-w')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UTILITIES_CSS_TIMEOUT_MS + 100)
    })
    expect(screen.getByTestId('remote-page')).toBeTruthy()
    expect(String(warn.mock.calls[0]?.[0])).toContain('did not load in time')
  })
})
