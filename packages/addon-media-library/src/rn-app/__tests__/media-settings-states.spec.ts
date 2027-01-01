// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultProviderRows } from '../../settings.js'
import { MediaSettingsScreen } from '../MediaSettingsScreen.js'
import { MediaSettingsSourceScreen } from '../MediaSettingsSourceScreen.js'
import { MediaSettingsSourcesScreen } from '../MediaSettingsSourcesScreen.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { setKitReorderList } from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

beforeEach(() => setKitReorderList(true))
afterEach(() => {
  cleanup()
  setKitReorderList(false)
})

const KEY = { $secret: 'secret://k', v: 1, set: true }
const rows = defaultProviderRows().map((row) =>
  row.id === 'tmdb' ? { ...row, apiKey: KEY } : { ...row, apiKey: null },
)
const formOf = (list: unknown): Record<string, unknown> => ({
  sections: [{ id: 'all', fields: [{ type: 'text', key: 'metadataProviders', value: list }] }],
})
const fails = (): never => {
  throw new Error('hub unreachable')
}
const NOTHING_BINNED = { keepDays: 30, totalBytes: 0, entries: [] }
const QUOTA = { configured: true, account: 'none', remaining: null, resetAt: null }

/** What the hub serves now; a spec changes it under a mounted screen. */
let served: unknown
let readFails = false
beforeEach(() => {
  served = rows
  readFails = false
})
const hub = (extra: Record<string, HubAnswer> = {}): Record<string, HubAnswer> => ({
  'auth.me': { id: 'u1', username: 'nora' },
  'mediaLibrary.listBin': NOTHING_BINNED,
  'mediaLibrary.subtitleQuota': QUOTA,
  'addonSettings.getScopedSettings': () => (readFails ? fails() : formOf(served)),
  ...extra,
})
const admin = (
  element: Parameters<typeof mountScreen>[0],
  extra: Record<string, HubAnswer> = {},
): ReturnType<typeof mountScreen> =>
  mountScreen(element, hub(extra), (host) => {
    host.isAdmin = true
  })
const library = (extra: Record<string, HubAnswer> = {}): ReturnType<typeof mountScreen> => {
  const view = admin(createElement(MediaSettingsScreen), extra)
  fireEvent.click(view.getByRole('tab', { name: 'Library' }))
  return view
}
interface Written {
  readonly patch: { readonly metadataProviders: readonly Record<string, unknown>[] }
}
const written = (): Written[] =>
  fakeHost.mutations
    .filter((m) => m.method === 'updateScopedSettings')
    .map((m) => m.input as unknown as Written)
const ids = (input: Written | undefined): unknown[] =>
  input?.patch.metadataProviders.map((row) => row['id']) ?? []

describe('the rows of the Library tab', () => {
  it.each([
    [true, 'On'],
    [false, 'Not available'],
  ])('online subtitles, configured %s, says %s', async (configured, said) => {
    const view = library({ 'mediaLibrary.subtitleQuota': { ...QUOTA, configured } })
    await waitFor(() =>
      expect(view.getByTestId('media-settings-subtitles').textContent).toContain(said),
    )
  })

  it('online subtitles says nothing while the hub has not said', async () => {
    const view = library({ 'mediaLibrary.subtitleQuota': fails })
    await waitFor(() => view.getByTestId('media-settings-subtitles'))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(view.getByTestId('media-settings-subtitles').textContent).toBe('Online subtitles')
  })

  it('a failed read of the settings says so, with a retry', async () => {
    readFails = true
    const view = library()
    await view.findByText('Could not read the settings')
    readFails = false
    fireEvent.click(view.getByText('Retry'))
    await waitFor(() => expect(view.queryByText('Could not read the settings')).toBeNull())
    expect(view.getByTestId('media-settings-sources').textContent).toContain('TMDB')
  })

  it('the Services tab says a failed read too', async () => {
    readFails = true
    const view = admin(createElement(MediaSettingsScreen))
    fireEvent.click(view.getByRole('tab', { name: 'Services' }))
    await view.findByText('Could not read the settings')
    expect(view.getByText('Retry')).toBeTruthy()
  })

  it.each([
    [NOTHING_BINNED, 'Empty'],
    [
      {
        keepDays: 30,
        totalBytes: 2_500_000_000,
        entries: [
          {
            id: 'b1',
            itemId: 'm1',
            title: 'One',
            kind: 'movie',
            files: 1,
            bytes: 2_500_000_000,
            binnedAt: 1_000_000,
            daysLeft: 12,
            folder: 'configured',
          },
        ],
      },
      '1 title · ',
    ],
  ])('the bin is a row like the others, its state at the end', async (list, said) => {
    const view = library({ 'mediaLibrary.listBin': list })
    await waitFor(() => expect(view.getByTestId('media-settings-bin').textContent).toContain(said))
    const row = view.getByTestId('media-settings-bin')
    expect(row.querySelector('[data-icon]')).toBeNull()
    expect(row.querySelector('small')?.textContent ?? '').toBe('')
  })
})

describe('a failed read on the source pages', () => {
  it.each([
    ['the list', createElement(MediaSettingsSourcesScreen)],
    ['a source', createElement(MediaSettingsSourceScreen, { source: 'tmdb' })],
  ])('%s says so, with a retry', async (_name, screen) => {
    readFails = true
    const view = admin(screen)
    await view.findByText('Could not read the settings')
    expect(view.getByText('Retry')).toBeTruthy()
    expect(view.queryByRole('switch')).toBeNull()
  })
})

describe('a save of the sources', () => {
  it('applies the order on the list as it is now, not as it was read', async () => {
    const view = admin(createElement(MediaSettingsSourcesScreen))
    fireEvent.click(await view.findByText('Move up TMDB'))
    served = rows.map((row) => (row.id === 'tvmaze' ? { ...row, enabled: false } : row))
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(1))
    expect(ids(written()[0]).slice(0, 3)).toEqual(['local', 'tmdb', 'arr'])
    expect(
      written()[0]?.patch.metadataProviders.find((row) => row['id'] === 'tvmaze'),
    ).toMatchObject({ enabled: false })
  })

  it('applies one source’s switch on the list as it is now', async () => {
    const view = admin(createElement(MediaSettingsSourceScreen, { source: 'tmdb' }))
    const toggle = await view.findByRole('switch', { name: 'Use this source' })
    served = [...rows].reverse()
    fireEvent.click(toggle)
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(1))
    expect(ids(written()[0])).toEqual([...rows].reverse().map((row) => row.id))
    expect(written()[0]?.patch.metadataProviders.find((row) => row['id'] === 'tmdb')).toEqual({
      ...rows.find((row) => row.id === 'tmdb'),
      enabled: false,
    })
  })

  it('a key typed for a source leaves its switch to whoever changed it since', async () => {
    const view = admin(createElement(MediaSettingsSourceScreen, { source: 'tmdb' }))
    const field = await view.findByLabelText('Read access token')
    served = rows.map((row) => (row.id === 'tmdb' ? { ...row, enabled: false } : row))
    fireEvent.change(field, { target: { value: 'typed' } })
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(written().length).toBe(1))
    expect(written()[0]?.patch.metadataProviders.find((row) => row['id'] === 'tmdb')).toMatchObject(
      { enabled: false, apiKey: 'typed' },
    )
  })

  it('writes nothing when the list cannot be read first, says so, and keeps the draft', async () => {
    const view = admin(createElement(MediaSettingsSourcesScreen))
    fireEvent.click(await view.findByText('Move up TMDB'))
    readFails = true
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(fakeHost.notices.length).toBe(1))
    expect(fakeHost.notices[0]?.message).toBe(
      'The settings could not be read again, so nothing was saved.',
    )
    expect(written()).toEqual([])
    expect(view.getByText('Save')).toBeTruthy()
  })

  it('a refused save keeps the draft', async () => {
    const view = admin(createElement(MediaSettingsSourceScreen, { source: 'tmdb' }), {
      'addonSettings.updateScopedSettings': fails,
    })
    fireEvent.change(await view.findByLabelText('Read access token'), {
      target: { value: 'typed' },
    })
    fireEvent.click(view.getByText('Save'))
    await waitFor(() => expect(fakeHost.notices.length).toBe(1))
    expect(view.getByLabelText('Read access token')).toHaveProperty('value', 'typed')
    expect(view.getByText('Save')).toBeTruthy()
  })

  it('does not show the old list as current when it cannot be read back', async () => {
    const view = admin(createElement(MediaSettingsSourcesScreen), {
      'addonSettings.updateScopedSettings': () => {
        readFails = true
        return null
      },
    })
    fireEvent.click(await view.findByText('Move up TMDB'))
    fireEvent.click(view.getByText('Save'))
    await view.findByText('Could not read the settings')
    expect(view.queryByTestId('reorder-tmdb')).toBeNull()
  })
})

describe('leaving a page with unsaved changes', () => {
  const ACTION = { type: 'GO_BACK' }
  const leave = async (times = 1): Promise<void> => {
    await act(async () => {
      for (let i = 0; i < times; i += 1) fakeHost.removalGuard?.(ACTION)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  const left = (): unknown[] =>
    fakeHost.navCalls.filter((call) => call.method === 'dispatch').map((call) => call.args[0])

  it('is not held with nothing to lose', async () => {
    const view = admin(createElement(MediaSettingsSourcesScreen))
    await view.findByText('Move up TMDB')
    expect(fakeHost.removalGuard).toBeNull()
  })

  it.each([
    [
      'a new order',
      createElement(MediaSettingsSourcesScreen),
      async (view: ReturnType<typeof mountScreen>): Promise<void> =>
        void fireEvent.click(await view.findByText('Move up TMDB')),
    ],
    [
      'a typed key',
      createElement(MediaSettingsSourceScreen, { source: 'tmdb' }),
      async (view: ReturnType<typeof mountScreen>): Promise<void> =>
        void fireEvent.change(await view.findByLabelText('Read access token'), {
          target: { value: 'typed' },
        }),
    ],
  ])('asks first with %s, once, and stays on a no', async (_name, screen, edit) => {
    const view = admin(screen)
    await edit(view)
    fakeHost.confirmAnswer = false
    // pressed again while the question is open: one question
    await leave(3)
    expect(fakeHost.confirms).toEqual([{ title: 'Discard changes?' }])
    expect(left()).toEqual([])
    expect(view.getByText('Save')).toBeTruthy()
    fakeHost.confirmAnswer = true
    await leave()
    await waitFor(() => expect(left()).toEqual([ACTION]))
  })

  it.each([
    ['discarded', 'Discard'],
    ['saved', 'Save'],
  ])('is not held once the draft is %s', async (_name, button) => {
    const view = admin(createElement(MediaSettingsSourcesScreen))
    fireEvent.click(await view.findByText('Move up TMDB'))
    await waitFor(() => expect(fakeHost.removalGuard).not.toBeNull())
    fireEvent.click(view.getByText(button))
    await waitFor(() => expect(fakeHost.removalGuard).toBeNull())
  })

  it('a new order is still held when the list cannot be read again', async () => {
    const view = admin(createElement(MediaSettingsSourcesScreen))
    fireEvent.click(await view.findByText('Move up TMDB'))
    readFails = true
    fakeHost.focused = false
    act(() => view.again())
    fakeHost.focused = true
    act(() => view.again())
    await view.findByText('Retry')
    expect(fakeHost.removalGuard).not.toBeNull()
  })
})

describe('the sources on a viewer without the list to put in order', () => {
  it('draws the addon’s form', () => {
    setKitReorderList(false)
    const view = admin(createElement(MediaSettingsSourcesScreen))
    expect(view.getByTestId('settings-schema-form').getAttribute('data-sections')).toBe('metadata')
  })
})
