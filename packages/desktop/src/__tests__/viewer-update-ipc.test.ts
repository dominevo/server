import { VIEWER_IPC } from '@dominevo/viewer-bridge'
import { describe, expect, it, vi } from 'vitest'
import { registerViewerUpdateIpc } from '../role/viewer-update-ipc'

interface FakeEvent {
  readonly url: string
}

const PAGE = 'dominevo-viewer://app/index.html'
const OTHER = 'https://evil.example/'

function setup() {
  const handlers = new Map<string, (event: FakeEvent) => unknown>()
  const installUpdate = vi.fn(() => ({ status: 'installing' as const }))
  registerViewerUpdateIpc<FakeEvent>({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    trusted: (event) => event.url === PAGE,
    appVersion: () => '1.2.3',
    updateStatus: () => ({ state: 'ready', version: '1.2.4' }),
    installUpdate,
    log: vi.fn(),
  })
  const call = (channel: string, url: string): unknown => handlers.get(channel)?.({ url })
  return { call, installUpdate }
}

describe('the bridge update handlers', () => {
  it('answer the bundle page with the version, the status and the install outcome', () => {
    const { call, installUpdate } = setup()
    expect(call(VIEWER_IPC.appVersion, PAGE)).toBe('1.2.3')
    expect(call(VIEWER_IPC.updateStatus, PAGE)).toEqual({ state: 'ready', version: '1.2.4' })
    expect(call(VIEWER_IPC.installUpdate, PAGE)).toEqual({ status: 'installing' })
    expect(installUpdate).toHaveBeenCalledTimes(1)
  })

  it('refuse any other page, and never reach the updater', () => {
    const { call, installUpdate } = setup()
    expect(call(VIEWER_IPC.appVersion, OTHER)).toBe('')
    expect(call(VIEWER_IPC.updateStatus, OTHER)).toEqual({ state: 'error', reason: 'refused' })
    expect(call(VIEWER_IPC.installUpdate, OTHER)).toEqual({ status: 'failed', message: 'refused' })
    expect(installUpdate).not.toHaveBeenCalled()
  })
})
