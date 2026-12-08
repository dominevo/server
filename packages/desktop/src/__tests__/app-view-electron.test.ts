import { beforeEach, describe, expect, it, vi } from 'vitest'

const created: { webPreferences: Record<string, unknown> }[] = []
const fromPartition = vi.fn((_partition: string) => ({ setCertificateVerifyProc: vi.fn() }))

vi.mock('electron', () => ({
  session: { fromPartition: (p: string) => fromPartition(p) },
  shell: { openExternal: vi.fn() },
  WebContentsView: class {
    webContents = {
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn(),
      getURL: () => '',
      isDestroyed: () => false,
      close: vi.fn(),
    }
    setBounds = vi.fn()
    constructor(options: { webPreferences: Record<string, unknown> }) {
      created.push(options)
    }
  },
}))

describe('the Electron view of a framed hub app', () => {
  beforeEach(() => {
    created.length = 0
    fromPartition.mockClear()
  })

  it('gets no preload (no bridge), isolation and sandbox, on the hub partition', async () => {
    const { createElectronAppViewHost } = await import('../role/app-view-electron')
    const win = {
      isDestroyed: () => false,
      getContentSize: () => [1200, 900],
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      webContents: { send: vi.fn() },
    }
    const host = createElectronAppViewHost({
      window: () => win,
      pinFor: () => null,
      log: vi.fn(),
    })
    host.createView('persist:hub-app:x', { x: 0, y: 0, width: 10, height: 10 })
    const prefs = created[0]?.webPreferences
    expect(prefs).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      partition: 'persist:hub-app:x',
    })
    expect(prefs).not.toHaveProperty('preload')
    expect(fromPartition).toHaveBeenCalledWith('persist:hub-app:x')
    expect(win.contentView.addChildView).toHaveBeenCalledTimes(1)
  })
})
