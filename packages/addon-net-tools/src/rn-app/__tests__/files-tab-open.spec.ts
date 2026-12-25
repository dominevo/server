// @vitest-environment jsdom
/** A tap on a file: it opens where the viewer can show files, and downloads as before where it cannot. */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowsableHostSchema } from '../net-schemas.js'
import type { OpenFiles } from '../OpenFiles.js'

const ROW = { key: 'a.txt', name: 'a.txt', kind: 'file', size: 3, modifiedAt: 1, permissions: null }
const actions = {
  listFolder: () => Promise.resolve({ kind: 'listed', entries: [] }),
}
const request = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))

/** Draws the browser over a kit with or without the newer pieces; the app decides once, when it loads. */
async function tab(newer: boolean) {
  vi.resetModules()
  const fakes = await import('./host-fakes.js')
  vi.doMock('react-native', () => fakes.nativeFake)
  vi.doMock('@dominevo/viewer-kit', () =>
    newer ? fakes.kitFake : { ...fakes.kitFake, KitPdfView: undefined },
  )
  vi.doMock('../net-api.js', () => ({ useNetActions: () => actions }))
  vi.doMock('../NetProblem.js', () => ({ useProblem: () => () => undefined }))
  vi.doMock('../NetClipboard.js', () => ({ useNetClipboard: () => null }))
  vi.doMock('../NetUploads.js', () => ({ CAN_UPLOAD: false, useHostUploads: () => null }))
  vi.doMock('../use-net-t.js', () => ({
    useNetT: () => (key: string) => key,
    useNetLanguage: () => 'en',
  }))
  for (const screen of ['FileInfoScreen', 'HostKeyScreen', 'PromptScreen', 'ShareCard'])
    vi.doMock(`../${screen}.js`, () => ({ [screen]: () => null }))
  vi.doMock('../NetUi.js', () => ({ ActionButton: () => null, ReadWarning: () => null }))
  const { FilesTab } = await import('../FilesTab.js')
  const { OpenFilesProvider, useOpenFiles } = await import('../OpenFiles.js')
  const held: { files: OpenFiles | null } = { files: null }
  const Probe = (): null => {
    held.files = useOpenFiles()
    return null
  }
  const browsable = {
    data: [
      BrowsableHostSchema.parse({
        hostId: 'h1',
        label: 'Host',
        system: 'linux',
        group: null,
        shares: [
          {
            id: 's1',
            name: 'files',
            label: null,
            protocol: 'sftp',
            readOnly: false,
            browsable: true,
          },
        ],
      }),
    ],
    error: null,
    loading: false,
    reload: () => undefined,
  }
  const drawing = fakes.draw(() =>
    React.createElement(
      OpenFilesProvider,
      null,
      React.createElement(Probe),
      React.createElement(FilesTab, {
        hostId: 'h1',
        shareId: 's1',
        browsable,
        hosts: [],
        retryToken: '',
        onScreen: () => undefined,
        onHostKeyChanged: () => undefined,
        onFixSignIn: () => undefined,
        onAddShare: () => undefined,
      }),
    ),
  )
  await fakes.settle()
  fakes.press('DataList', 'onRowPress', { ...ROW, isFolder: false })
  await fakes.settle()
  return { drawing, downloads: fakes.DOWNLOADS, open: held.files?.state?.file.name ?? null }
}

beforeEach(() => {
  request.mockClear()
  vi.stubGlobal('fetch', request)
})
afterEach(() => vi.unstubAllGlobals())

// Each case loads the whole browser afresh.
describe('a tap on a file', { timeout: 60_000 }, () => {
  it('opens it on an up-to-date viewer, and downloads nothing', async () => {
    const { downloads, open, drawing } = await tab(true)
    expect(open).toBe('a.txt')
    expect(downloads).not.toHaveBeenCalled()
    drawing.close()
  })
  it('downloads it on a viewer that cannot show files', async () => {
    const { downloads, open, drawing } = await tab(false)
    expect(open).toBeNull()
    expect(downloads).toHaveBeenCalledTimes(1)
    drawing.close()
  })
})
