// @vitest-environment jsdom
import { createElement } from 'react'
import { focusManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaBinScreen } from '../MediaBinScreen.js'
import { MediaFileHistoryScreen } from '../MediaFileHistoryScreen.js'
import { MediaSeasonFilesScreen } from '../MediaSeasonFilesScreen.js'
import { MediaBinSettingsRow } from '../components/MediaBinSettingsRow.js'
import { MediaBinSheet, type MediaBinSheetProps } from '../components/MediaBinSheet.js'
import { episodeList } from '../media-files.js'
import { fakeHost, type FakeHost } from './host-stubs/fake-host.js'
import { setKitRow } from './host-stubs/viewer-kit.js'
import { BIN, E2, E3, E3_COPY, E5, HISTORY, TITLE, preview } from './media-files-fixture.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  setKitRow(true)
  focusManager.setFocused(undefined)
})

const admin = (host: FakeHost): void => {
  host.isAdmin = true
}
const sent = (method: string) => fakeHost.mutations.filter((m) => m.method === method)
/** A mutation reaches the hub a turn after the press: "nothing was sent" is asked after it would have. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
const withExtras = (file: typeof E2) => ({ ...file, extras: [] })
const moved = {
  entryId: 'b1',
  moved: 1,
  movedBytes: 1,
  results: [{ id: 'f2', name: 'two.mkv', refusal: null }],
  stoppedFetching: false,
}
const sheet = (over: Partial<MediaBinSheetProps> = {}) =>
  createElement(MediaBinSheet, {
    itemId: 's1',
    fileIds: null,
    titles: new Map(),
    all: [E2, E3, E3_COPY, E5],
    onClose: () => undefined,
    onMoved: () => undefined,
    ...over,
  })
const [ENTRY] = BIN.entries
const TWO = {
  ...BIN,
  totalBytes: 5_000_000_000,
  entries: [ENTRY, { ...ENTRY, id: 'b2', files: 3 }],
}
const emptying = async (answer: (input: Readonly<Record<string, unknown>>) => unknown) => {
  const view = mountScreen(
    createElement(MediaBinScreen),
    { 'mediaLibrary.listBin': TWO, 'mediaLibrary.emptyBin': answer },
    admin,
  )
  await waitFor(() => view.getByTestId('media-bin-empty'))
  fireEvent.click(view.getByTestId('media-bin-empty'))
  await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
}

describe('emptying deletes what was counted', () => {
  it('asks for each shown entry by name and adds the answers up', async () => {
    await emptying(() => ({ removed: 2, removedBytes: 1_000_000_000, failed: 0 }))
    expect(sent('emptyBin').map((m) => m.input)).toEqual([{ entryId: 'b1' }, { entryId: 'b2' }])
    expect(fakeHost.notices[0]?.title).toBe('4 files deleted, 2 GB freed')
  })

  it('tells a partial result as it is', async () => {
    await emptying((input) => {
      if (input.entryId === 'b2') throw new Error('socket closed')
      return { removed: 2, removedBytes: 1_000_000_000, failed: 0 }
    })
    expect(fakeHost.notices[0]?.title).toContain('2 files')
    expect(fakeHost.notices[0]?.message).toContain('did not answer for 3 files')
  })
})

describe('the confirmation of a move', () => {
  it('moves everything by the ids that were shown, with the switch turned off', async () => {
    const view = mountScreen(
      sheet(),
      {
        'mediaLibrary.previewFileBin': preview({
          files: [withExtras(E2), withExtras(E3)],
          stopFetching: 'possible',
        }),
        'mediaLibrary.binFiles': moved,
      },
      admin,
    )
    await waitFor(() => view.getByRole('switch'))
    fireEvent.click(view.getByRole('switch'))
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await waitFor(() => expect(sent('binFiles')).toHaveLength(1))
    expect(sent('binFiles')[0]?.input).toEqual({
      itemId: 's1',
      fileIds: ['f2', 'f3'],
      stopFetching: false,
    })
  })

  it('cannot be confirmed once reading it again failed', async () => {
    let reads = 0
    const view = mountScreen(
      sheet(),
      {
        'mediaLibrary.previewFileBin': () => {
          reads += 1
          if (reads > 1) throw new Error('socket closed')
          return preview()
        },
      },
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-file-f2'))
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => view.getByText('Could not work out what would move'))
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await settled()
    expect(sent('binFiles')).toEqual([])
  })

  it('stays open while the move is unanswered, so its result is read', async () => {
    let closed = 0
    let answer: (value: unknown) => void = () => undefined
    const view = mountScreen(
      sheet({ onClose: () => (closed += 1) }),
      {
        'mediaLibrary.previewFileBin': preview(),
        'mediaLibrary.binFiles': () => new Promise((resolve) => (answer = resolve)),
      },
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-file-f2'))
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await waitFor(() => expect(sent('binFiles')).toHaveLength(1))
    fireEvent.click(view.getByTestId('media-bin-cancel'))
    expect(closed).toBe(0)
    answer(moved)
    await waitFor(() => expect(closed).toBe(1))
  })

  it('counts and weighs only what will move', async () => {
    const view = mountScreen(
      sheet(),
      {
        'mediaLibrary.previewFileBin': preview({
          files: [withExtras(E2), withExtras(E5)],
          totalBytes: 3_500_000_000,
        }),
      },
      admin,
    )
    await waitFor(() => view.getByText('Move 1 file to the bin?'))
    expect(view.getByText(/In all 1\.7 GB/)).toBeTruthy()
  })

  it('cannot be confirmed when nothing can move, and says why', async () => {
    const view = mountScreen(
      sheet(),
      { 'mediaLibrary.previewFileBin': preview({ files: [withExtras(E5)] }) },
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-none'))
    fireEvent.click(view.getByTestId('media-bin-confirm'))
    await settled()
    expect(sent('binFiles')).toEqual([])
  })

  it('calls a file a copy against every file of the title', async () => {
    const view = mountScreen(
      sheet(),
      { 'mediaLibrary.previewFileBin': preview({ files: [withExtras(E3_COPY)] }) },
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-file-f4'))
    expect(view.getByTestId('media-bin-file-f4').textContent).toContain('Copy 720p')
  })
})

describe('leaving the bin page', () => {
  it('still tells what a restore did', async () => {
    let answer: (value: unknown) => void = () => undefined
    const view = mountScreen(
      createElement(MediaBinScreen),
      {
        'mediaLibrary.listBin': BIN,
        'mediaLibrary.restoreBinEntry': () => new Promise((resolve) => (answer = resolve)),
      },
      admin,
    )
    await waitFor(() => view.getByTestId('media-bin-restore-b1'))
    fireEvent.click(view.getByTestId('media-bin-restore-b1'))
    await waitFor(() => expect(sent('restoreBinEntry')).toHaveLength(1))
    view.unmount()
    answer({ restored: 2, results: [] })
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
  })

  it('sends the days picked', async () => {
    const view = mountScreen(
      createElement(MediaBinScreen),
      { 'mediaLibrary.listBin': BIN, 'mediaLibrary.setBinKeepDays': { keepDays: 7 } },
      admin,
    )
    await waitFor(() => view.getByText('7 days'))
    fireEvent.click(view.getByText('7 days'))
    await waitFor(() => expect(sent('setBinKeepDays')).toHaveLength(1))
    expect(sent('setBinKeepDays')[0]?.input).toEqual({ days: 7 })
  })
})

describe('pages around the files', () => {
  it('says a season has no files, not the title', async () => {
    const view = mountScreen(
      createElement(MediaSeasonFilesScreen, { itemId: 's1', season: 1 }),
      { 'mediaLibrary.getTitleFiles': TITLE },
      admin,
    )
    await waitFor(() => view.getByText('No files for this season'))
  })

  it('asks the history of this title, and says when older rows are not shown', async () => {
    let asked: unknown = null
    const [row] = HISTORY
    const view = mountScreen(
      createElement(MediaFileHistoryScreen, { itemId: 's1' }),
      {
        'mediaLibrary.listFileHistory': (input: unknown) => {
          asked = input
          return Array.from({ length: 100 }, (_, index) => ({ ...row, id: `h${index}` }))
        },
      },
      admin,
    )
    await waitFor(() => view.getByTestId('media-history-older'))
    expect(asked).toEqual({ itemId: 's1', limit: 100 })
  })

  it('shows what the bin holds in the settings, also on a viewer without the kit row', async () => {
    for (const kitRow of [true, false]) {
      setKitRow(kitRow)
      const view = mountScreen(
        createElement(MediaBinSettingsRow),
        { 'mediaLibrary.listBin': BIN },
        admin,
      )
      await waitFor(() => expect(view.container.textContent).toContain('2.5 GB'))
      expect(view.container.textContent).toContain('Bin')
      cleanup()
    }
  })
})

describe('a long run of episodes', () => {
  const of = (numbers: readonly number[]) =>
    numbers.map((episodeNumber) => ({ seasonNumber: 2, episodeNumber }))

  it('is said as ranges', () => {
    expect(episodeList(of([3, 1, 2, 4, 5, 6]))).toBe('S2 E1-E6')
    expect(episodeList(of([1, 2, 4, 6, 7, 8]))).toBe('S2 E1, S2 E2, S2 E4, S2 E6-E8')
  })
})
