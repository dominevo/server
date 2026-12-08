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
  async load(url: string): Promise<void> {
    this.loads.push(url)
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
}

function setup() {
  const views: FakeView[] = []
  const notify = vi.fn()
  const openExternal = vi.fn()
  const log = vi.fn()
  const host: AppViewHost = {
    contentSize: () => CONTENT,
    createView: (partition) => {
      const view = new FakeView(partition)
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
})
