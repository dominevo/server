import { describe, expect, it, vi } from 'vitest'
import {
  wireViewerNavigation,
  type ViewerNavigationContents,
  type ViewerNavigationListener,
  type ViewerWindowOpenAnswer,
  type ViewerWindowOpenDetails,
} from '../role/viewer-navigation'

const PAGE = 'dominevo-viewer://app/cameras'
const HUB_FILE = 'https://hub.example:4443/api/export/e1?sig=abc'

function setup() {
  const listeners = new Map<string, ViewerNavigationListener>()
  let openHandler: ((details: ViewerWindowOpenDetails) => ViewerWindowOpenAnswer) | null = null
  const contents: ViewerNavigationContents = {
    on: (event, listener) => listeners.set(event, listener),
    setWindowOpenHandler: (handler) => {
      openHandler = handler
    },
  }
  const openExternal = vi.fn()
  const log = vi.fn()
  wireViewerNavigation(contents, { openExternal, log })
  const navigate = (eventName: string, url: string, isMainFrame: boolean): boolean => {
    const preventDefault = vi.fn()
    listeners.get(eventName)?.({ url, isMainFrame, preventDefault })
    return preventDefault.mock.calls.length > 0
  }
  const open = (url: string): ViewerWindowOpenAnswer | undefined => openHandler?.({ url })
  return { navigate, open, openExternal, log, listeners }
}

const EVENTS = ['will-navigate', 'will-redirect', 'will-frame-navigate'] as const

describe('the bundled viewer window never leaves the bundle', () => {
  it.each(EVENTS)('%s inside the bundle goes on', (eventName) => {
    const { navigate, openExternal } = setup()
    expect(navigate(eventName, PAGE, true)).toBe(false)
    expect(navigate(eventName, PAGE, false)).toBe(false)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it.each(
    EVENTS,
  )('%s of the main frame to a web link is stopped and opened outside', (eventName) => {
    const { navigate, openExternal } = setup()
    expect(navigate(eventName, 'https://example.com/docs', true)).toBe(true)
    expect(openExternal).toHaveBeenCalledWith('https://example.com/docs')
  })

  it.each(EVENTS)('%s of a sub-frame is stopped and opens nothing', (eventName) => {
    const { navigate, openExternal, log } = setup()
    expect(navigate(eventName, 'https://example.com/ad', false)).toBe(true)
    expect(openExternal).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('away from the bundle refused'))
  })

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'dominevo-viewer://other/x',
  ])('a navigation to %s is stopped and opens nothing', (url) => {
    const { navigate, openExternal } = setup()
    expect(navigate('will-navigate', url, true)).toBe(true)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('window.open never opens a window; a web link goes to the system browser', () => {
    const { open, openExternal } = setup()
    expect(open('https://example.com/docs')).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith('https://example.com/docs')
  })

  it('window.open of a hub address is a link like any other: the shell fetches nothing', () => {
    const { open, openExternal } = setup()
    expect(open(HUB_FILE)).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith(HUB_FILE)
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it.each([
    'blob:https://hub.example:4443/1',
    'file:///etc/passwd',
    'javascript:alert(1)',
    PAGE,
  ])('window.open of %s opens nothing', (url) => {
    const { open, openExternal, log } = setup()
    expect(open(url)).toEqual({ action: 'deny' })
    expect(openExternal).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('window.open'))
  })
})
