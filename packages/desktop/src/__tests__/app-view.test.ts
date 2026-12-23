import { describe, expect, it, vi } from 'vitest'
import {
  AppViewManager,
  type AppViewEvents,
  type AppViewHandle,
  type AppViewHost,
} from '../role/app-view'
import { appViewPartition, MAX_APP_VIEWS } from '../role/app-view-policy'

const ORIGIN = 'https://hub.lan:4443'
const HANDOFF = `${ORIGIN}/api/auth/browser-handoff?code=chc_1`
const BOUNDS = { x: 10, y: 20, width: 800, height: 600 }
const CONTENT = { width: 1200, height: 900 }

class FakeView implements AppViewHandle {
  events: AppViewEvents | null = null
  readonly loads: string[] = []
  readonly bounds: unknown[] = []
  destroyed = 0
  constructor(readonly partition: string) {}
  readonly pending: Array<{ reject: (err: Error) => void }> = []
  /** When true, load() stays pending until rejected through `pending`, like loadURL. */
  holdLoads = false
  async load(url: string): Promise<void> {
    this.loads.push(url)
    if (this.holdLoads) {
      await new Promise<void>((_resolve, reject) => this.pending.push({ reject }))
    }
  }
  setBounds(b: unknown): void {
    this.bounds.push(b)
  }
  destroy(): void {
    this.destroyed += 1
  }
  wire(events: AppViewEvents): void {
    this.events = events
  }
  readonly downloads: string[] = []
  takesDownloads = true
  download(url: string): boolean {
    this.downloads.push(url)
    return this.takesDownloads
  }
}

function setup() {
  const views: FakeView[] = []
  const notify = vi.fn()
  const openExternal = vi.fn()
  const log = vi.fn()
  const host: AppViewHost = {
    contentSize: () => CONTENT,
    createView: (target) => {
      const view = new FakeView(target.partition)
      views.push(view)
      return view
    },
    openExternal,
    notify,
    log,
  }
  const manager = new AppViewManager(host)
  manager.markPrepared(ORIGIN)
  return { manager, views, notify, openExternal, log }
}

const request = { hubOrigin: ORIGIN, handoffUrl: HANDOFF, loadAfter: '/admin', bounds: BOUNDS }

describe('framed hub app view', () => {
  it('opens on the hub partition, loads the handoff, then the app page', () => {
    const { manager, views, notify } = setup()
    expect(manager.open(request).status).toBe('open')
    expect(views[0]?.partition).toBe(appViewPartition(ORIGIN))
    expect(views[0]?.loads).toEqual([HANDOFF])
    views[0]?.events?.onLoaded(HANDOFF)
    expect(views[0]?.loads).toEqual([HANDOFF, `${ORIGIN}/admin`])
    expect(notify).not.toHaveBeenCalled()
    views[0]?.events?.onLoaded(`${ORIGIN}/admin`)
    expect(notify).toHaveBeenCalledWith('app-view-1', { kind: 'loaded' })
  })

  it('gives each hub its own partition, never the viewer one', () => {
    expect(appViewPartition('https://a.lan')).not.toBe(appViewPartition('https://b.lan'))
    expect(appViewPartition('https://a.lan')).toBe(appViewPartition('https://A.lan'))
    expect(appViewPartition('https://a.lan')).not.toBe('persist:viewer')
  })

  it('refuses an origin that was not prepared', () => {
    const { manager, views, log } = setup()
    const other = 'https://other.lan'
    const result = manager.open({
      ...request,
      hubOrigin: other,
      handoffUrl: `${other}/api/auth/browser-handoff?x=1`,
    })
    expect(result).toEqual({ status: 'refused', reason: 'origin-not-prepared' })
    expect(views).toHaveLength(0)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('origin-not-prepared'))
  })

  it('refuses a handoff off the hub origin or path, and an escaping loadAfter', () => {
    const { manager } = setup()
    expect(
      manager.open({ ...request, handoffUrl: 'https://evil.lan/api/auth/browser-handoff?x=1' }),
    ).toEqual({ status: 'refused', reason: 'handoff-outside-origin' })
    expect(manager.open({ ...request, handoffUrl: `${ORIGIN}/other` })).toEqual({
      status: 'refused',
      reason: 'handoff-outside-origin',
    })
    expect(manager.open({ ...request, loadAfter: '//evil.lan/x' })).toEqual({
      status: 'refused',
      reason: 'invalid-request',
    })
    expect(manager.open('nope')).toEqual({ status: 'refused', reason: 'invalid-request' })
  })

  it('refuses invalid bounds on open and on resize', () => {
    const { manager, views } = setup()
    const bad = [
      { ...BOUNDS, width: NaN },
      { ...BOUNDS, x: -1 },
      { ...BOUNDS, width: 0 },
      { ...BOUNDS, width: 5000 },
      { ...BOUNDS, height: '9' },
      null,
    ]
    for (const bounds of bad) {
      expect(manager.open({ ...request, bounds })).toEqual({
        status: 'refused',
        reason: 'invalid-bounds',
      })
    }
    manager.open(request)
    expect(manager.setBounds('app-view-1', { ...BOUNDS, width: Infinity })).toBe('invalid-bounds')
    expect(manager.setBounds('app-view-1', { x: 0, y: 0, width: 2000, height: 10 })).toBe(
      'invalid-bounds',
    )
    expect(views[0]?.bounds).toEqual([])
    expect(manager.setBounds('app-view-1', { x: 0, y: 0, width: 100, height: 100 })).toBeNull()
    expect(views[0]?.bounds).toHaveLength(1)
    expect(manager.setBounds('nope', BOUNDS)).toBe('unknown-view')
  })

  it('stops a navigation off the hub origin and sends a web link to the system browser', () => {
    const { manager, views, openExternal } = setup()
    manager.open(request)
    const events = views[0]?.events
    expect(events?.onNavigate(`${ORIGIN}/admin/x`, true)).toBe(true)
    expect(events?.onNavigate('https://example.com/a', true)).toBe(false)
    expect(openExternal).toHaveBeenCalledWith('https://example.com/a')
    expect(events?.onNavigate('file:///etc/passwd', true)).toBe(false)
    expect(events?.onNavigate('https://example.com/frame', false)).toBe(false)
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('limits open views', () => {
    const { manager } = setup()
    for (let i = 0; i < MAX_APP_VIEWS; i += 1) expect(manager.open(request).status).toBe('open')
    expect(manager.open(request)).toEqual({ status: 'refused', reason: 'view-limit' })
  })

  it('close frees the view once, reports closed, and later events do nothing', () => {
    const { manager, views, notify } = setup()
    manager.open(request)
    manager.close('app-view-1')
    manager.close('app-view-1')
    expect(views[0]?.destroyed).toBe(1)
    expect(manager.openCount).toBe(0)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith('app-view-1', { kind: 'closed' })
    views[0]?.events?.onLoaded(HANDOFF)
    views[0]?.events?.onFailed('late')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(views[0]?.loads).toEqual([HANDOFF])
  })

  it('closeAll frees every view, and a failed load is reported and logged', () => {
    const { manager, views, notify, log } = setup()
    manager.open(request)
    manager.open(request)
    views[0]?.events?.onFailed('ERR_CONNECTION_REFUSED (-102)')
    expect(notify).toHaveBeenCalledWith('app-view-1', {
      kind: 'failed',
      reason: 'ERR_CONNECTION_REFUSED (-102)',
    })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('failed to load'))
    manager.closeAll()
    expect(views.map((v) => v.destroyed)).toEqual([1, 1])
    expect(manager.openCount).toBe(0)
  })

  function holdingSetup() {
    const view = new FakeView('p')
    view.holdLoads = true
    const notify = vi.fn()
    const log = vi.fn()
    const host: AppViewHost = {
      contentSize: () => CONTENT,
      createView: () => view,
      openExternal: vi.fn(),
      notify,
      log,
    }
    const manager = new AppViewManager(host)
    manager.markPrepared(ORIGIN)
    return { manager, view, notify, log }
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  it('a sign-in load superseded by the follow-up load (ERR_ABORTED) does not fail the view', async () => {
    const { manager, view, notify, log } = holdingSetup()
    expect(manager.open(request).status).toBe('open')
    // did-finish-load of the sign-in page starts the follow-up load; Electron then
    // rejects the still-pending sign-in promise naming the new URL.
    view.events?.onLoaded(HANDOFF)
    view.pending[0]?.reject(new Error(`ERR_ABORTED (-3) loading '${ORIGIN}/admin'`))
    await settle()
    expect(notify).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('failed to load'))
    expect(manager.openCount).toBe(1)
  })

  it('a sign-in load that really fails while still in the handoff fails the view', async () => {
    const { manager, view, notify } = holdingSetup()
    manager.open(request)
    view.pending[0]?.reject(new Error('ERR_CONNECTION_REFUSED (-102)'))
    await settle()
    expect(notify).toHaveBeenCalledWith('app-view-1', {
      kind: 'failed',
      reason: 'ERR_CONNECTION_REFUSED (-102)',
    })
  })

  it('a handoff that leaves the origin (navigation or redirect) reports failed, not a blank view', () => {
    const { manager, views, notify, openExternal } = setup()
    manager.open(request)
    expect(views[0]?.events?.onRedirect('https://evil.lan/x')).toBe(false)
    expect(notify).toHaveBeenCalledWith('app-view-1', {
      kind: 'failed',
      reason: 'the handoff left the hub origin',
    })
    expect(openExternal).not.toHaveBeenCalled()
    manager.open(request)
    views[1]?.events?.onNavigate('https://evil.lan/y', true)
    expect(notify).toHaveBeenCalledWith('app-view-2', {
      kind: 'failed',
      reason: 'the handoff left the hub origin',
    })
    // a failed view never proceeds to the app page
    views[1]?.events?.onLoaded(HANDOFF)
    expect(views[1]?.loads).toEqual([HANDOFF])
  })

  it('a redirect to the same origin passes and an off-origin one is never opened externally', () => {
    const { manager, views, openExternal } = setup()
    manager.open(request)
    expect(views[0]?.events?.onRedirect(`${ORIGIN}/admin`)).toBe(true)
    expect(views[0]?.events?.onRedirect('https://example.com/')).toBe(false)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('a non-2xx handoff reports failed instead of loading signed out', () => {
    const { manager, views, notify } = setup()
    manager.open(request)
    views[0]?.events?.onResponse(401)
    expect(notify).toHaveBeenCalledWith('app-view-1', {
      kind: 'failed',
      reason: 'the handoff answered HTTP 401',
    })
    views[0]?.events?.onLoaded(HANDOFF)
    expect(views[0]?.loads).toEqual([HANDOFF])
    manager.open(request)
    views[1]?.events?.onResponse(200)
    views[1]?.events?.onLoaded(HANDOFF)
    expect(views[1]?.loads).toEqual([HANDOFF, `${ORIGIN}/admin`])
  })

  it('window.open on the hub origin is handed to the view as a download, never to the system browser', () => {
    const { manager, views, openExternal, log } = setup()
    manager.open(request)
    views[0]?.events?.onOpenWindow(`${ORIGIN}/api/export/e1?token=abc`)
    expect(views[0]?.downloads).toEqual([`${ORIGIN}/api/export/e1?token=abc`])
    expect(openExternal).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('window.open refused'))
  })

  it('window.open the view does not take as a download is denied and logged', () => {
    const { manager, views, openExternal, log } = setup()
    manager.open(request)
    const view = views[0]
    if (view !== undefined) view.takesDownloads = false
    view?.events?.onOpenWindow('https://example.com/')
    expect(view?.downloads).toEqual(['https://example.com/'])
    expect(openExternal).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('window.open refused'))
  })
})
