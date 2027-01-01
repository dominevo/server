// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { defaultProviderRows } from '../../settings.js'
import { MediaSettingsPageScreen } from '../MediaSettingsPageScreen.js'
import { MediaSettingsScreen } from '../MediaSettingsScreen.js'
import { MediaSettingsSourceScreen } from '../MediaSettingsSourceScreen.js'
import { MediaSettingsSourcesScreen } from '../MediaSettingsSourcesScreen.js'
import { parseMediaPath } from '../media-routes.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { setKitReorderList, setKitSettingsFrame } from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

beforeEach(() => setKitReorderList(true))
afterEach(() => {
  cleanup()
  setKitReorderList(false)
  setKitSettingsFrame(false)
})

const KEY = { $secret: 'secret://k', v: 1, set: true }
const rows = defaultProviderRows().map((row) =>
  row.id === 'tmdb' ? { ...row, apiKey: KEY } : { ...row, apiKey: null },
)
const field = (key: string, value: unknown): Record<string, unknown> => ({
  type: 'text',
  key,
  value,
})
const FORM = {
  sections: [
    {
      id: 'all',
      fields: [
        field('folderRoots', '/media/a\n/media/b'),
        field('videoRoots', '/media/c'),
        field('analysisWindowStart', '02:00'),
        field('analysisWindowEnd', '06:00'),
        field('seriesArrUrl', 'http://series.invalid'),
        field('seriesArrKey', KEY),
        field('metadataProviders', rows),
      ],
    },
  ],
}
const HUB = {
  'auth.me': { id: 'u1', username: 'nora' },
  'mediaLibrary.getAgeLimit': { maxAge: 12, showUnrated: false },
  'addonSettings.getScopedSettings': FORM,
}
const asAdmin = (element: Parameters<typeof mountScreen>[0]): ReturnType<typeof mountScreen> =>
  mountScreen(element, HUB, (host) => {
    host.isAdmin = true
  })
const tabs = (): ReturnType<typeof mountScreen> => asAdmin(createElement(MediaSettingsScreen))
const pushed = (): unknown[] =>
  fakeHost.navCalls.filter((call) => call.method === 'push').map((call) => call.args)

describe('the Library and Services tabs on a viewer with host API 38', () => {
  it('Library is one row per page, each saying what is stored, and no form', async () => {
    const view = tabs()
    fireEvent.click(view.getByRole('tab', { name: 'Library' }))
    await view.findByText('02:00–06:00')
    expect(view.getByTestId('media-settings-folders').textContent).toContain('3')
    expect(view.getByTestId('media-settings-sources').textContent).toContain('TMDB, TVmaze')
    expect(view.getByTestId('media-settings-watch').textContent).toContain('Automatic')
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
  })

  it('a row opens its page, and the tab is still there behind it', async () => {
    const view = tabs()
    fireEvent.click(view.getByRole('tab', { name: 'Library' }))
    fireEvent.click(await view.findByTestId('media-settings-analysis'))
    expect(pushed()).toEqual([['SettingsPage', { page: 'analysis' }]])
    expect(view.getByRole('tab', { name: 'Library' }).getAttribute('aria-selected')).toBe('true')
  })

  it('Services says which is used and which is not connected', async () => {
    const view = tabs()
    fireEvent.click(view.getByRole('tab', { name: 'Services' }))
    await waitFor(() =>
      expect(view.getByTestId('media-settings-sonarr').textContent).toContain('On'),
    )
    expect(view.getByTestId('media-settings-radarr').textContent).toContain('Not connected')
    expect(view.getByTestId('media-settings-plex').textContent).toContain('Not connected')
  })

  it('anybody else reads nothing of the hub’s settings', async () => {
    let asked = 0
    const view = mountScreen(createElement(MediaSettingsScreen), {
      ...HUB,
      'addonSettings.getScopedSettings': () => ((asked += 1), FORM),
    })
    await view.findByText('Your age limit')
    expect(view.queryAllByRole('tab')).toEqual([])
    expect(asked).toBe(0)
  })
})

describe('a settings page', () => {
  it('draws its sections of the form and nothing else', () => {
    const view = asAdmin(createElement(MediaSettingsPageScreen, { page: 'sonarr' }))
    expect(view.getByTestId('settings-schema-form').getAttribute('data-sections')).toBe(
      'series,seriesConnection,seriesFolders,seriesImport',
    )
    expect(fakeHost.header?.title).toBe('Sonarr')
  })

  it('is not drawn for anybody else', () => {
    const view = mountScreen(createElement(MediaSettingsPageScreen, { page: 'plex' }), HUB)
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
    expect(view.getByText('Only an administrator can change these settings')).toBeTruthy()
  })

  it('has a path of its own', () => {
    expect(parseMediaPath('/settings/folders')).toEqual({
      name: 'SettingsPage',
      params: { page: 'folders' },
    })
    expect(parseMediaPath('/settings/sources')?.name).toBe('SettingsSources')
    expect(parseMediaPath('/settings/sources/tmdb')).toEqual({
      name: 'SettingsSource',
      params: { source: 'tmdb' },
    })
    expect(parseMediaPath('/settings/subtitle-look')?.name).toBe('SubtitleLook')
    expect(parseMediaPath('/settings/nothing')).toBeNull()
  })
})

const written = (): unknown[] =>
  fakeHost.mutations.filter((m) => m.method === 'updateScopedSettings').map((m) => m.input)

describe('on a viewer with a settings frame', () => {
  it('the frame draws the tabs, and the page none of its own', () => {
    setKitSettingsFrame(true)
    const view = asAdmin(createElement(MediaSettingsScreen, {}))
    const frame = view.getByTestId('kit-frame')
    expect(frame.getAttribute('data-tabs')).toBe('You,Library,Services,People')
    expect(view.queryByRole('tab')).toBeNull()
  })
})

describe('the sources of the details', () => {
  it('a new order is a draft: nothing is written until Save, then the whole rows', async () => {
    const view = asAdmin(createElement(MediaSettingsSourcesScreen))
    fireEvent.click(await view.findByText('Move up TMDB'))
    expect(written()).toEqual([])
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(1))
    const [local, arr, tmdb, ...rest] = rows
    expect(written()[0]).toEqual({
      addonId: 'media-library',
      cap: 'media-library',
      scope: 'cluster',
      patch: { metadataProviders: [local, tmdb, arr, ...rest] },
    })
  })

  it('Discard puts the served order back', async () => {
    const view = asAdmin(createElement(MediaSettingsSourcesScreen))
    fireEvent.click(await view.findByText('Move up TMDB'))
    fireEvent.click(view.getByText('Discard'))
    expect(view.queryByText('Save')).toBeNull()
    expect(written()).toEqual([])
  })

  it('says why a source does not answer', async () => {
    const view = asAdmin(createElement(MediaSettingsSourcesScreen))
    const omdb = await view.findByTestId('reorder-omdb')
    expect(omdb.textContent).toContain('Key missing')
  })

  it('a source’s switch keeps its stored key as it was served', async () => {
    const view = asAdmin(createElement(MediaSettingsSourceScreen, { source: 'tmdb' }))
    fireEvent.click(await view.findByRole('switch', { name: 'Use this source' }))
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(1))
    expect(written()[0]).toMatchObject({
      patch: {
        metadataProviders: rows.map((row) =>
          row.id === 'tmdb' ? { ...row, enabled: false, apiKey: KEY } : row,
        ),
      },
    })
  })

  it('the kit is handed the stored key as it was served, to show it on a press', async () => {
    const view = asAdmin(createElement(MediaSettingsSourceScreen, { source: 'tmdb' }))
    const held = await view.findByTestId('secret-stored')
    expect(held.getAttribute('data-stored')).toBe(JSON.stringify(KEY))
  })

  it('a typed key replaces it, and Clear removes it', async () => {
    const view = asAdmin(createElement(MediaSettingsSourceScreen, { source: 'tmdb' }))
    fireEvent.change(await view.findByLabelText('Read access token'), {
      target: { value: 'new-token' },
    })
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(1))
    fireEvent.click(view.getByText('Clear'))
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(2))
    const keys = written().map((input) =>
      JSON.stringify(input).includes('new-token') ? 'typed' : 'other',
    )
    expect(keys).toEqual(['typed', 'other'])
    expect(JSON.stringify(written()[1])).toContain('$secretClear')
  })

  it('a source that needs no key has its switch alone', async () => {
    const view = asAdmin(createElement(MediaSettingsSourceScreen, { source: 'tvmaze' }))
    await view.findByRole('switch', { name: 'Use this source' })
    expect(view.queryByText('Access')).toBeNull()
  })
})
