import { VIEWER_IPC } from '@dominevo/viewer-bridge'
import { describe, expect, it, vi } from 'vitest'
import {
  isBundleTopFrame,
  registerViewerPageIpc,
  type PageIpcListener,
  type PageSenderFrame,
} from '../role/viewer-page-ipc'

interface FakeEvent {
  readonly senderFrame: PageSenderFrame | null
}

const PAGE = 'dominevo-viewer://app/index.html'
const TOP: PageSenderFrame = { url: PAGE, parent: null }
/** A frame inside the page that shows a document of the bundle itself. */
const NESTED: PageSenderFrame = { url: PAGE, parent: TOP }
const FOREIGN: PageSenderFrame = { url: 'https://evil.example/', parent: null }

function setup() {
  const handlers = new Map<string, PageIpcListener<FakeEvent>>()
  const holdKeys = vi.fn(() => ['ctrl+r'] as const)
  const downloadHubFile = vi.fn(async () => ({ status: 'saved' }) as const)
  const log = vi.fn()
  registerViewerPageIpc<FakeEvent>({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    senderFrame: (event) => event.senderFrame,
    holdKeys,
    downloadHubFile,
    log,
  })
  const call = (channel: string, senderFrame: PageSenderFrame | null, payload: unknown): unknown =>
    handlers.get(channel)?.({ senderFrame }, payload)
  return { call, holdKeys, downloadHubFile, log }
}

const REQUEST = { url: 'https://hub.example/f', headers: { Authorization: 'Bearer x' } }

describe('isBundleTopFrame', () => {
  it('is the top frame of the window showing the bundle, and nothing else', () => {
    expect(isBundleTopFrame(TOP)).toBe(true)
    expect(isBundleTopFrame(NESTED)).toBe(false)
    expect(isBundleTopFrame(FOREIGN)).toBe(false)
    expect(isBundleTopFrame(null)).toBe(false)
    expect(isBundleTopFrame(undefined)).toBe(false)
  })
})

describe('the bridge handlers of the bundle page', () => {
  it('answer the top frame of the bundle, passing the page payload through untouched', async () => {
    const { call, holdKeys, downloadHubFile } = setup()
    expect(call(VIEWER_IPC.holdKeys, TOP, ['ctrl+r', 'ctrl+w'])).toEqual(['ctrl+r'])
    expect(holdKeys).toHaveBeenCalledWith(['ctrl+r', 'ctrl+w'])
    await expect(call(VIEWER_IPC.downloadHubFile, TOP, REQUEST)).resolves.toEqual({
      status: 'saved',
    })
    // The headers reach the downloader exactly as the page sent them.
    expect(downloadHubFile).toHaveBeenCalledWith(REQUEST)
  })

  it.each([
    ['a frame nested in the page', NESTED],
    ['a page outside the bundle', FOREIGN],
    ['a sender with no frame', null],
  ])('refuse %s and never reach the shell', async (_name, frame) => {
    const { call, holdKeys, downloadHubFile, log } = setup()
    expect(call(VIEWER_IPC.holdKeys, frame, ['ctrl+w'])).toEqual([])
    await expect(call(VIEWER_IPC.downloadHubFile, frame, REQUEST)).resolves.toEqual({
      status: 'refused',
      reason: 'not-allowed',
    })
    expect(holdKeys).not.toHaveBeenCalled()
    expect(downloadHubFile).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(2)
  })
})
