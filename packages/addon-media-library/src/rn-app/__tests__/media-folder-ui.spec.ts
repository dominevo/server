// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaFilesScreen } from '../MediaFilesScreen.js'
import { MediaFolderPreviewScreen } from '../MediaFolderPreviewScreen.js'
import { MediaFolderScreen } from '../MediaFolderScreen.js'
import { fakeHost, type FakeHost } from './host-stubs/fake-host.js'
import { HISTORY, TITLE } from './media-files-fixture.js'
import { TARGETS, movePreview, running, usePreview } from './media-folder-fixture.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const admin = (host: FakeHost): void => {
  host.isAdmin = true
}
const hub = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  'mediaLibrary.getTitleFiles': TITLE,
  'mediaLibrary.listFileHistory': HISTORY,
  'mediaLibrary.listMoveTargets': TARGETS,
  'mediaLibrary.getMoveStatus': null,
  'mediaLibrary.previewMove': movePreview(),
  'mediaLibrary.previewUseFolder': usePreview(),
  'personalDeviceApp.listMine': [{ deviceId: 7 }],
  ...over,
})
const folder = (over: Record<string, unknown> = {}) =>
  mountScreen(createElement(MediaFolderScreen, { itemId: 's1' }), hub(over), admin)
const previewPage = (mode: 'move' | 'use', over: Record<string, unknown> = {}) =>
  mountScreen(
    createElement(MediaFolderPreviewScreen, {
      id: 's1',
      mode,
      to: 'lib2',
      name: 'Sample series',
    }),
    hub(over),
    admin,
  )
const sent = (method: string) => fakeHost.mutations.filter((m) => m.method === method)

describe('choosing a folder', () => {
  it('asks nothing of a person who is not an administrator', () => {
    let asked = 0
    const view = mountScreen(
      createElement(MediaFolderScreen, { itemId: 's1' }),
      hub({ 'mediaLibrary.listMoveTargets': () => (asked += 1) }),
    )
    expect(view.getByText('Only an administrator can manage files')).toBeTruthy()
    expect(asked).toBe(0)
  })

  it('offers the preview only once a folder is picked, its name proposed', async () => {
    const view = folder()
    await waitFor(() => view.getByTestId('media-folder-new'))
    expect(view.queryByTestId('media-folder-preview')).toBeNull()
    fireEvent.click(view.getByTestId('media-folder-new'))
    expect(view.getByTestId('media-folder-name').getAttribute('value')).toBe('Sample series')
    expect(view.getByTestId('media-folder-library-lib2').textContent).toContain(
      'Free space is not known',
    )
    fireEvent.click(view.getByTestId('media-folder-library-lib2'))
    fireEvent.click(view.getByTestId('media-folder-pick'))
    fireEvent.click(view.getByTestId('media-folder-preview'))
    expect(fakeHost.navCalls.at(-1)?.args).toEqual([
      'FolderPreview',
      { id: 's1', mode: 'move', to: 'lib2', name: 'Sample series' },
    ])
  })
})

describe('the preview of a move', () => {
  it('starts the move with the choice shown', async () => {
    const view = previewPage('move', {
      'mediaLibrary.startMove': { operationId: 'mv1', refusal: null },
    })
    await waitFor(() => view.getByTestId('media-folder-start'))
    fireEvent.click(view.getByTestId('media-folder-start'))
    await waitFor(() => expect(sent('startMove')).toHaveLength(1))
    expect(sent('startMove')[0]?.input).toEqual({
      itemId: 's1',
      folderId: 'lib2',
      folderName: 'Sample series',
    })
  })

  it('says why in the button’s place', async () => {
    const view = previewPage('move', {
      'mediaLibrary.previewMove': movePreview({ refusal: 'no-space' }),
    })
    await waitFor(() => view.getByText('The disk does not have enough free space.'))
    expect(view.queryByTestId('media-folder-start')).toBeNull()
  })

  it('moves nothing into an empty library folder until the disk is confirmed', async () => {
    const view = previewPage('move', {
      'mediaLibrary.previewMove': movePreview({ emptyLibrary: true }),
      'mediaLibrary.startMove': { operationId: 'mv1', refusal: null },
    })
    await waitFor(() => view.getByRole('switch', { name: 'It is the right disk' }))
    fireEvent.click(view.getByTestId('media-folder-start'))
    expect(sent('startMove')).toHaveLength(0)
    fireEvent.click(view.getByRole('switch', { name: 'It is the right disk' }))
    fireEvent.click(view.getByTestId('media-folder-start'))
    await waitFor(() => expect(sent('startMove')).toHaveLength(1))
  })

  it('says a refusal met when starting, and stays', async () => {
    const view = previewPage('move', {
      'mediaLibrary.startMove': { operationId: null, refusal: 'move-running' },
    })
    await waitFor(() => view.getByTestId('media-folder-start'))
    fireEvent.click(view.getByTestId('media-folder-start'))
    await waitFor(() => view.getByText('Another title is being moved. Only one at a time.'))
    expect(fakeHost.navCalls.map((call) => call.method)).not.toContain('goBack')
  })
})

describe('using a folder that has the files', () => {
  it('lists what is missing and warns of lost marks', async () => {
    const view = previewPage('use', {
      'mediaLibrary.previewUseFolder': usePreview({ historyLost: 2 }),
    })
    await waitFor(() => view.getByText('S2 E6'))
    expect(view.getByTestId('media-folder-lost')).toBeTruthy()
    expect(view.getByTestId('media-folder-start')).toBeTruthy()
  })
})

describe('while it moves', () => {
  const status = (over = {}) => ({ 'mediaLibrary.getMoveStatus': running(over) })

  it('says how far it is, and promises a notification only with a phone to get it', async () => {
    const view = folder(status())
    await waitFor(() => view.getByText('9 of 25 files'))
    await waitFor(() => view.getByText(/You are told when it ends/))
    expect(view.queryByTestId('media-folder-new')).toBeNull()
    cleanup()
    const none = folder({ ...status(), 'personalDeviceApp.listMine': [] })
    await waitFor(() => none.getByText('9 of 25 files'))
    expect(none.queryByText(/You are told when it ends/)).toBeNull()
  })

  it('interrupts only after the question', async () => {
    const view = folder({ ...status(), 'mediaLibrary.stopMove': { stopping: true } })
    await waitFor(() => view.getByTestId('media-folder-stop'))
    fakeHost.confirmAnswer = false
    fireEvent.click(view.getByTestId('media-folder-stop'))
    await waitFor(() => expect(fakeHost.confirms).toHaveLength(1))
    expect(sent('stopMove')).toHaveLength(0)
    fakeHost.confirmAnswer = true
    fireEvent.click(view.getByTestId('media-folder-stop'))
    await waitFor(() => expect(sent('stopMove')).toHaveLength(1))
  })

  it('has no Interrupt when it cannot stop', async () => {
    const view = folder(status({ canStop: false, step: 'remove' }))
    await waitFor(() => view.getByTestId('media-folder-moving'))
    expect(view.queryByTestId('media-folder-stop')).toBeNull()
  })

  it('is shown by the files page', async () => {
    const view = mountScreen(
      createElement(MediaFilesScreen, { itemId: 's1' }),
      hub(status()),
      admin,
    )
    await waitFor(() => view.getByTestId('media-files-moving'))
  })
})

describe('a last step left pending', () => {
  const pending = running({
    step: 'remove',
    reason: 'library-absent',
    filesDone: 4,
    secondsLeft: null,
    currentFile: null,
  })

  it('says what waits and why, and what Interrupt really does', async () => {
    const view = folder({
      'mediaLibrary.getMoveStatus': pending,
      'mediaLibrary.stopMove': { stopping: true },
    })
    await waitFor(() => view.getByTestId('media-folder-pending'))
    expect(view.getByTestId('media-folder-pending').textContent).toContain(
      'The disk of the destination folder is not there.',
    )
    expect(view.queryByText(/originals are still in place/)).toBeNull()
    expect(view.getByText('4 of 25 files')).toBeTruthy()
    fakeHost.confirmAnswer = false
    fireEvent.click(view.getByTestId('media-folder-stop'))
    await waitFor(() => expect(fakeHost.confirms).toHaveLength(1))
    expect(fakeHost.confirmMessage).toContain(
      'Files already moved stay in the new folder, the others stay where they were. Nothing is deleted.',
    )
  })
})

describe('a read of the move that failed', () => {
  it('shows the error over “never moved”, not the chooser', async () => {
    let fails = false
    const view = folder({
      'mediaLibrary.getMoveStatus': () => {
        if (fails) throw new Error('offline')
        return null
      },
    })
    await waitFor(() => view.getByTestId('media-folder-new'))
    fails = true
    await act(() => view.client.refetchQueries())
    await waitFor(() => view.getByText('Could not read the folders'))
    expect(view.queryByTestId('media-folder-new')).toBeNull()
  })
})

describe('a preview that changed before the press', () => {
  const answers = <T>(first: T, then: T): (() => T) => {
    let asked = 0
    return () => (asked++ === 0 ? first : then)
  }

  it('shows the new one and waits for another press', async () => {
    const view = previewPage('use', {
      'mediaLibrary.previewUseFolder': answers(usePreview(), usePreview({ historyLost: 3 })),
      'mediaLibrary.useFolder': {
        changed: 24,
        found: 24,
        total: 25,
        historyLost: 3,
        refusal: null,
      },
    })
    await waitFor(() => view.getByTestId('media-folder-start'))
    fireEvent.click(view.getByTestId('media-folder-start'))
    await waitFor(() => view.getByTestId('media-folder-changed'))
    expect(view.getByTestId('media-folder-lost')).toBeTruthy()
    expect(sent('useFolder')).toHaveLength(0)
    fireEvent.click(view.getByTestId('media-folder-start'))
    await waitFor(() => expect(sent('useFolder')).toHaveLength(1))
    await waitFor(() => expect(JSON.stringify(fakeHost.notices)).toContain('3 marks'))
  })

  it('does not start a move that turned short of space', async () => {
    const view = previewPage('move', {
      'mediaLibrary.previewMove': answers(movePreview(), movePreview({ refusal: 'no-space' })),
    })
    await waitFor(() => view.getByTestId('media-folder-start'))
    fireEvent.click(view.getByTestId('media-folder-start'))
    await waitFor(() => view.getByTestId('media-folder-changed'))
    expect(sent('startMove')).toHaveLength(0)
    expect(view.queryByTestId('media-folder-start')).toBeNull()
  })
})

describe('after it ended', () => {
  it('says how, why and which files stayed', async () => {
    const view = folder({
      'mediaLibrary.getMoveStatus': running({
        state: 'failed',
        step: null,
        canStop: false,
        reason: 'no-space',
        keptFiles: [{ name: 'Sample S02E01.mkv', reason: 'playing' }],
      }),
    })
    await waitFor(() => view.getByText('Not moved'))
    expect(view.getByText('The other disk does not have enough free space.')).toBeTruthy()
    expect(view.getByText('Sample S02E01.mkv')).toBeTruthy()
    expect(view.getByTestId('media-folder-new')).toBeTruthy()
  })
})
