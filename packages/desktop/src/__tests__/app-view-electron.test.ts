import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppViewEvents } from '../role/app-view'

type Listener = (event: object) => void
type VerifyProc = (request: unknown, callback: (code: number) => void) => void
type PermissionRequest = (
  contents: unknown,
  permission: string,
  callback: (ok: boolean) => void,
  details: { requestingUrl: string },
) => void
type PermissionCheck = (contents: unknown, permission: string, origin: string) => boolean

const captured: {
  verify: VerifyProc | null
  request: PermissionRequest | null
  check: PermissionCheck | null
} = { verify: null, request: null, check: null }

const created: { webPreferences: Record<string, unknown> }[] = []
const contentsHandlers = new Map<string, Listener>()
const openExternal = vi.fn()
type WillDownload = (event: { preventDefault(): void }, item: unknown) => void
const willDownload: WillDownload[] = []
const downloadURL = vi.fn()
const sessionStub = {
  on: (event: string, listener: WillDownload) => {
    if (event === 'will-download') willDownload.push(listener)
  },
  setCertificateVerifyProc: (h: VerifyProc) => {
    captured.verify = h
  },
  setPermissionRequestHandler: (h: PermissionRequest) => {
    captured.request = h
  },
  setPermissionCheckHandler: (h: PermissionCheck) => {
    captured.check = h
  },
}
const fromPartition = vi.fn((_partition: string) => sessionStub)

vi.mock('electron', () => ({
  session: { fromPartition: (p: string) => fromPartition(p) },
  shell: { openExternal: (u: string) => openExternal(u) },
  WebContentsView: class {
    webContents = {
      on: (event: string, listener: Listener) => {
        contentsHandlers.set(event, listener)
      },
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn(),
      downloadURL: (url: string) => downloadURL(url),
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

const HUB = 'https://hub.lan:4443'
const TARGET = {
  partition: 'persist:hub-app:x',
  hubOrigin: HUB,
  bounds: { x: 0, y: 0, width: 10, height: 10 },
}

async function makeHost(pinFor: (hostname: string) => string | null = () => null) {
  const { createElectronAppViewHost } = await import('../role/app-view-electron')
  const log = vi.fn()
  const win = {
    isDestroyed: () => false,
    getContentSize: () => [1200, 900],
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    webContents: { send: vi.fn() },
  }
  const host = createElectronAppViewHost({
    window: () => win,
    pinFor,
    downloadsDir: () => '/home/op/Downloads',
    log,
  })
  return { host, win, log }
}

describe('the Electron view of a framed hub app', () => {
  beforeEach(() => {
    created.length = 0
    contentsHandlers.clear()
    willDownload.length = 0
    captured.verify = captured.request = captured.check = null
    vi.clearAllMocks()
  })

  it('gets no preload (no bridge), isolation and sandbox, on the hub partition', async () => {
    const { host, win } = await makeHost()
    host.createView(TARGET)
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

  it('fetches a window.open on its own hub through its own web contents, and no other address', async () => {
    const { host } = await makeHost()
    const handle = host.createView(TARGET)
    host.createView(TARGET)
    // One download wiring per partition, however many views share it.
    expect(willDownload).toHaveLength(1)
    expect(handle.download(`${HUB}/api/export/e1`)).toBe(true)
    expect(downloadURL).toHaveBeenCalledWith(`${HUB}/api/export/e1`)
    expect(handle.download('https://evil.lan/f')).toBe(false)
    expect(handle.download(`blob:https://evil.lan/1`)).toBe(false)
    expect(handle.download('data:text/plain,hi')).toBe(false)
    expect(downloadURL).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['another origin', 'https://files.lan/f.mp4'],
    ['a data: address', 'data:text/csv,a;b'],
    ['a blob of the page', `blob:${HUB}/1`],
  ])('saves a download the page starts from %s through the save dialog, as before', async (_n, url) => {
    const { host } = await makeHost()
    host.createView(TARGET)
    const prevent = vi.fn()
    const setSaveDialogOptions = vi.fn()
    willDownload[0]?.(
      { preventDefault: prevent },
      {
        getURLChain: () => [url],
        getMimeType: () => 'video/mp4',
        getContentDisposition: () => '',
        getFilename: () => '../f.mp4',
        setSaveDialogOptions,
        once: vi.fn(),
      },
    )
    expect(prevent).not.toHaveBeenCalled()
    expect(setSaveDialogOptions).toHaveBeenCalledWith({ defaultPath: '/home/op/Downloads/f.mp4' })
  })

  it('saves nothing when the hub answers a window.open with a page', async () => {
    const { host, log } = await makeHost()
    const handle = host.createView(TARGET)
    handle.download(`${HUB}/login`)
    const prevent = vi.fn()
    const setSaveDialogOptions = vi.fn()
    willDownload[0]?.(
      { preventDefault: prevent },
      {
        getURLChain: () => [`${HUB}/login`],
        getMimeType: () => 'text/html',
        getContentDisposition: () => '',
        getFilename: () => 'login.html',
        setSaveDialogOptions,
        once: vi.fn(),
      },
    )
    expect(prevent).toHaveBeenCalledTimes(1)
    expect(setSaveDialogOptions).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('a page, not a file'))
  })

  it('trusts the pin held for the hostname being verified', async () => {
    const pinFor = vi.fn(() => 'AA:BB')
    const { host } = await makeHost(pinFor)
    host.createView(TARGET)
    captured.verify?.(
      {
        hostname: 'hub.lan',
        verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        certificate: {
          issuerCert: { fingerprint: 'AA:BB' },
          subjectName: '',
          issuerName: '',
          validStart: 0,
          validExpiry: 0,
        },
      },
      vi.fn(),
    )
    expect(pinFor).toHaveBeenCalledWith('hub.lan')
  })

  it('denies every permission but clipboard write and fullscreen on the hub origin, logging each denial', async () => {
    const { host, log } = await makeHost()
    host.createView(TARGET)
    const request = captured.request
    const check = captured.check
    if (request === null || check === null) throw new Error('permission handlers not installed')
    const ask = (permission: string, url: string): boolean => {
      const answer = vi.fn()
      request(null, permission, answer, { requestingUrl: url })
      return answer.mock.calls[0]?.[0] === true
    }
    for (const permission of ['media', 'notifications', 'geolocation', 'hid', 'display-capture']) {
      expect(ask(permission, `${HUB}/admin`)).toBe(false)
      expect(check(null, permission, HUB)).toBe(false)
    }
    expect(ask('fullscreen', `${HUB}/admin`)).toBe(true)
    expect(ask('clipboard-sanitized-write', `${HUB}/admin`)).toBe(true)
    expect(check(null, 'fullscreen', HUB)).toBe(true)
    expect(ask('fullscreen', 'https://evil.lan/')).toBe(false)
    expect(check(null, 'fullscreen', 'https://evil.lan')).toBe(false)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('permission media denied'))
  })

  it('judges a main-frame navigation once and never opens a redirect externally', async () => {
    const { host } = await makeHost()
    const handle = host.createView(TARGET)
    const onNavigate = vi.fn(() => false)
    const onRedirect = vi.fn(() => false)
    const events: AppViewEvents = {
      onNavigate,
      onRedirect,
      onOpenWindow: vi.fn(),
      onResponse: vi.fn(),
      onLoaded: vi.fn(),
      onFailed: vi.fn(),
    }
    handle.wire(events)
    const prevent = vi.fn()
    const call = (name: string, event: object): void => {
      contentsHandlers.get(name)?.(event)
    }
    call('will-navigate', { url: 'https://x.lan/', isMainFrame: true, preventDefault: prevent })
    call('will-frame-navigate', {
      url: 'https://x.lan/',
      isMainFrame: true,
      preventDefault: prevent,
    })
    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith('https://x.lan/', true)
    call('will-frame-navigate', {
      url: 'https://x.lan/f',
      isMainFrame: false,
      preventDefault: prevent,
    })
    expect(onNavigate).toHaveBeenLastCalledWith('https://x.lan/f', false)
    call('will-redirect', { url: 'https://x.lan/r', preventDefault: prevent })
    expect(onRedirect).toHaveBeenCalledWith('https://x.lan/r')
    expect(prevent).toHaveBeenCalledTimes(3)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('closes every view when the viewer renderer reloads, navigates away or crashes', async () => {
    const { closeViewsWhenViewerResets } = await import('../role/app-view-electron')
    const navigation: ((d: { isMainFrame: boolean; isSameDocument: boolean }) => void)[] = []
    const gone: (() => void)[] = []
    const closeAll = vi.fn()
    closeViewsWhenViewerResets(
      {
        on(event: 'did-start-navigation' | 'render-process-gone', listener: never) {
          if (event === 'did-start-navigation') navigation.push(listener)
          else gone.push(listener)
        },
      },
      closeAll,
    )
    navigation[0]?.({ isMainFrame: false, isSameDocument: false })
    navigation[0]?.({ isMainFrame: true, isSameDocument: true })
    expect(closeAll).not.toHaveBeenCalled()
    navigation[0]?.({ isMainFrame: true, isSameDocument: false })
    expect(closeAll).toHaveBeenCalledTimes(1)
    gone[0]?.()
    expect(closeAll).toHaveBeenCalledTimes(2)
  })
})
