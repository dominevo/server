// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MediaBinScreen } from '../MediaBinScreen.js'
import { MediaFilesScreen } from '../MediaFilesScreen.js'
import { MediaSeasonFilesScreen } from '../MediaSeasonFilesScreen.js'
import { MediaBinSheet } from '../components/MediaBinSheet.js'
import { useFilesMenu } from '../use-files-menu.js'
import { fakeHost, type FakeHost } from './host-stubs/fake-host.js'
import { BIN, HISTORY, TITLE, preview } from './media-files-fixture.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const admin = (host: FakeHost): void => {
  host.isAdmin = true
}
const hub = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  'mediaLibrary.getTitleFiles': TITLE,
  'mediaLibrary.listFileHistory': HISTORY,
  'mediaLibrary.previewFileBin': preview(),
  'mediaLibrary.listBin': BIN,
  ...over,
})
const fails = (): never => {
  throw new Error('socket closed')
}
const sent = (method: string) => fakeHost.mutations.filter((m) => m.method === method)

describe('who sees it', () => {
  it('asks the hub nothing for a person who is not an administrator', async () => {
    let asked = 0
    const view = mountScreen(
      createElement(MediaFilesScreen, { itemId: 's1' }),
      hub({ 'mediaLibrary.getTitleFiles': () => (asked += 1) }),
    )
    expect(view.getByText('Only an administrator can manage files')).toBeTruthy()
    expect(view.queryByTestId('media-files-folder')).toBeNull()
    expect(view.queryByTestId('media-files-bin-all')).toBeNull()
    expect(asked).toBe(0)
  })
})

describe('the entry in a title’s menu', () => {
  function Entries(): ReactElement {
    const sections = useFilesMenu('s1')
    return createElement('p', null, `entries:${sections.flatMap((s) => s.entries).length}`)
  }

  it('is there for an administrator only', () => {
    const person = mountScreen(createElement(Entries), hub())
    expect(person.getByText('entries:0')).toBeTruthy()
    cleanup()
    const manager = mountScreen(createElement(Entries), hub(), admin)
    expect(manager.getByText('entries:1')).toBeTruthy()
  })
})

describe('the files of a title', () => {
  it('says free space is not known, never zero', async () => {
    const view = mountScreen(createElement(MediaFilesScreen, { itemId: 's1' }), hub(), admin)
    await waitFor(() => view.getByTestId('media-files-folder'))
    expect(view.getByText('Free space is not known')).toBeTruthy()
    expect(view.getByTestId('media-files-season-2').textContent).toContain(
      'one episode has more than one copy',
    )
  })

  it('shows a failed read with a retry, not an empty title', async () => {
    const view = mountScreen(
      createElement(MediaFilesScreen, { itemId: 's1' }),
      hub({ 'mediaLibrary.getTitleFiles': fails }),
      admin,
    )
    await waitFor(() => view.getByText('Could not read the files of this title'))
    expect(view.getByText('Retry')).toBeTruthy()
    expect(view.queryByText('No files for this title')).toBeNull()
  })

  it('moves nothing until the confirmation, and then the chosen files only', async () => {
    const view = mountScreen(
      createElement(MediaSeasonFilesScreen, { itemId: 's1', season: 2 }),
      hub({
        'mediaLibrary.binFiles': {
          entryId: 'b1',
          moved: 1,
          movedBytes: 1,
          results: [{ id: 'f2', name: 'two.mkv', refusal: null }],
          stoppedFetching: false,
        },
      }),
      admin,
    )
    await waitFor(() => view.getByTestId('media-file-f2'))
    fireEvent.click(view.getByTestId('media-file-options-f2'))
    fireEvent.click(view.getByTestId('media-menu-file-bin'))
    await waitFor(() => view.getByTestId('media-bin-file-f2'))
    expect(sent('binFiles')).toEqual([])
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await waitFor(() => expect(sent('binFiles')).toHaveLength(1))
    expect(sent('binFiles')[0]?.input).toEqual({
      itemId: 's1',
      fileIds: ['f2'],
      stopFetching: false,
    })
  })
})

describe('the confirmation', () => {
  const sheet = () =>
    createElement(MediaBinSheet, {
      itemId: 's1',
      fileIds: null,
      titles: new Map(),
      all: [],
      onClose: () => undefined,
      onMoved: () => undefined,
    })

  it('offers no switch when the hub cannot leave episodes out', async () => {
    const view = mountScreen(sheet(), hub(), admin)
    await waitFor(() => view.getByTestId('media-bin-followed'))
    expect(view.queryByRole('switch')).toBeNull()
  })

  it('sends stop fetching when offered and left on, and tells of a shared folder', async () => {
    const view = mountScreen(
      sheet(),
      hub({
        'mediaLibrary.previewFileBin': preview({ stopFetching: 'possible', sharedManager: true }),
        'mediaLibrary.binFiles': {
          entryId: 'b1',
          moved: 1,
          movedBytes: 1,
          results: [{ id: 'f2', name: 'two.mkv', refusal: null }],
          stoppedFetching: true,
        },
      }),
      admin,
    )
    await waitFor(() => view.getByRole('switch'))
    expect(view.getByTestId('media-bin-shared')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(sent('binFiles')[0]?.input.stopFetching).toBe(true)
  })

  it('says how many moved and why each of the others stayed', async () => {
    const view = mountScreen(
      sheet(),
      hub({
        'mediaLibrary.binFiles': {
          entryId: 'b1',
          moved: 1,
          movedBytes: 1,
          results: [
            { id: 'f2', name: 'two.mkv', refusal: null },
            { id: 'f5', name: 'five.mkv', refusal: 'playing' },
          ],
          stoppedFetching: false,
        },
      }),
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-file-f2'))
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await waitFor(() => view.getByTestId('media-bin-partial'))
    expect(view.getByText('1 of 2 files moved to the bin')).toBeTruthy()
    expect(view.getByText('five.mkv: Someone is playing it.')).toBeTruthy()
    expect(within(view.getByTestId('media-bin-partial')).queryByText(/two\.mkv/)).toBeNull()
  })

  it('cannot be confirmed before the preview answered', async () => {
    const view = mountScreen(sheet(), hub({ 'mediaLibrary.previewFileBin': fails }), admin)
    await waitFor(() => view.getByText('Could not work out what would move'))
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    expect(sent('binFiles')).toEqual([])
  })
})

describe('the bin', () => {
  it('says empty only once the hub answered with nothing', async () => {
    const view = mountScreen(
      createElement(MediaBinScreen),
      hub({ 'mediaLibrary.listBin': { keepDays: 30, totalBytes: 0, entries: [] } }),
      admin,
    )
    expect(view.queryByText('The bin is empty')).toBeNull()
    await waitFor(() => view.getByText('The bin is empty'))
    expect(view.queryByTestId('media-bin-empty')).toBeNull()
  })

  it('shows a failed read with a retry', async () => {
    const view = mountScreen(
      createElement(MediaBinScreen),
      hub({ 'mediaLibrary.listBin': fails }),
      admin,
    )
    await waitFor(() => view.getByText('Could not read the bin'))
    expect(view.queryByText('The bin is empty')).toBeNull()
  })

  it('empties only after its own confirmation, which names files and space', async () => {
    const view = mountScreen(
      createElement(MediaBinScreen),
      hub({ 'mediaLibrary.emptyBin': { removed: 2, removedBytes: 1, failed: 0 } }),
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-empty'))
    fakeHost.confirmAnswer = false
    fireEvent.click(view.getByTestId('media-bin-empty'))
    await waitFor(() => expect(fakeHost.confirms).toHaveLength(1))
    expect(fakeHost.confirmMessage).toContain('2 files, 2.5 GB')
    expect(sent('emptyBin')).toEqual([])
    fakeHost.confirmAnswer = true
    fireEvent.click(view.getByTestId('media-bin-empty'))
    await waitFor(() => expect(sent('emptyBin')).toHaveLength(1))
  })

  it('says why a file was not restored', async () => {
    const view = mountScreen(
      createElement(MediaBinScreen),
      hub({
        'mediaLibrary.restoreBinEntry': {
          restored: 1,
          results: [
            { id: 'a', name: 'a.mkv', refusal: null },
            { id: 'b', name: 'b.mkv', refusal: 'target-exists' },
          ],
        },
      }),
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-restore-b1'))
    fireEvent.click(view.getByTestId('media-bin-restore-b1'))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(fakeHost.notices[0]).toMatchObject({
      title: '1 of 2 files restored',
      message: 'b.mkv: Another file is already in its place.',
    })
  })
})
