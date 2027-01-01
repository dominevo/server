// @vitest-environment jsdom
/**
 * The media app on a computer: the sections are a column beside the pages, which stays on a title's
 * page and goes away under the player. A phone and a narrow window keep the kit's section bar.
 */
import { createElement, useState } from 'react'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaBrowseRoot } from '../MediaBrowseRoot.js'
import { MediaFrameProvider, forgetSection, useMediaFrame } from '../media-frame.js'
import { popToRoot } from '../media-back.js'
import { useMediaImmersive } from '../use-media-nav.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { Platform, windowSize } from './host-stubs/react-native.js'
import { restoredSections } from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

const phone = { os: Platform.OS, width: windowSize.width }

beforeEach(() => {
  Platform.OS = 'web'
  windowSize.width = 1440
  forgetSection()
})
afterEach(() => {
  cleanup()
  restoredSections.clear()
  Platform.OS = phone.os
  windowSize.width = phone.width
})

const root = createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } })
const onRoot = vi.fn(() => true)
const onSettings = vi.fn()
function framed(child: ReturnType<typeof createElement>, initial: 'home' | 'movies' = 'home') {
  return createElement(MediaFrameProvider, { initial, onRoot, onSettings, children: child })
}
const headerActions = (): readonly unknown[] =>
  (fakeHost.header?.actions ?? []).map((action) => action.id)

describe('the side column of the media app', () => {
  it('a computer has the sections in a column, named and marked, and no section bar', async () => {
    const view = mountScreen(framed(root))
    const column = await view.findByTestId('media-side-column')
    const tabs = [...column.querySelectorAll('[data-role="tab"]')]
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Home', 'Series', 'Movies', 'Videos'])
    expect(tabs.map((tab) => tab.getAttribute('data-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ])
    expect(view.queryByTestId('app-sections')).toBeNull()
    expect(fakeHost.header).toMatchObject({ title: 'Home' })
    // Settings live at the column's foot, so the bar keeps only the search
    expect(headerActions()).toEqual(['media-search'])
    fireEvent.click(view.getByTestId('media-side-settings'))
    expect(onSettings).toHaveBeenCalledTimes(1)
  })

  it('a section picked in the column goes back to the root and shows its page', async () => {
    onRoot.mockClear()
    const view = mountScreen(framed(root))
    fireEvent.click(await view.findByTestId('media-side-movies'))
    expect(onRoot).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
  })

  it.each([
    ['leaves it', false, 'Movies'],
    ['stays on it', true, 'Home'],
  ])('a section picked while a page holds its draft: the person %s', async (_name, stays, shown) => {
    let stay = (): void => undefined
    function Stay(): null {
      stay = useMediaFrame().noteStay
      return null
    }
    // made anew at each render, so the change of focus is seen
    const Held = (): ReturnType<typeof createElement> =>
      framed(
        createElement(
          'div',
          null,
          createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } }),
          createElement(Stay),
        ),
      )
    const view = mountScreen(createElement(Held), {}, (host) => {
      host.focused = false
    })
    onRoot.mockReturnValueOnce(false)
    fireEvent.click(await view.findByTestId('media-side-movies'))
    const marked = (): (string | null)[] =>
      [...view.getByTestId('media-side-column').querySelectorAll('[data-selected="true"]')].map(
        (tab) => tab.textContent,
      )
    // the page is still there: the column does not say another section
    expect(marked()).toEqual(['Home'])
    if (stays) act(() => stay())
    fakeHost.focused = true
    act(() => view.again())
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: shown }))
    expect(marked()).toEqual([shown])
  })

  it('opens on the section a link asked for, else on the one last used', async () => {
    const first = mountScreen(framed(root, 'movies'))
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
    first.unmount()
    mountScreen(framed(root))
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
  })

  it('a title opened by a link marks its section, and Back lands on Home', async () => {
    const Linked = () =>
      createElement(MediaFrameProvider, {
        initial: 'home',
        linked: 'movies',
        onRoot,
        onSettings,
        children: createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } }),
      })
    const marked = (view: ReturnType<typeof mountScreen>) =>
      [...view.getByTestId('media-side-column').querySelectorAll('[data-selected="true"]')].map(
        (tab) => tab.textContent,
      )
    // the title is on top: the sections under it are not looked at
    const view = mountScreen(createElement(Linked), {}, (host) => {
      host.focused = false
    })
    await view.findByTestId('media-side-column')
    expect(marked(view)).toEqual(['Movies'])
    // the page under the title is Home, not the section that is marked
    expect(view.queryByTestId('media-browse-pending')).toBeNull()
    fakeHost.focused = true
    act(() => view.again())
    await waitFor(() => expect(marked(view)).toEqual(['Home']))
    expect(fakeHost.header).toMatchObject({ title: 'Home' })
  })

  it('a phone, and a narrow browser window, keep the section bar', async () => {
    Platform.OS = 'ios'
    windowSize.width = 390
    const onPhone = mountScreen(framed(root))
    expect(await onPhone.findByTestId('app-sections')).toBeTruthy()
    expect(onPhone.queryByTestId('media-side-column')).toBeNull()
    expect(headerActions()).toEqual(['media-search', 'media-settings'])
    onPhone.unmount()
    Platform.OS = 'web'
    windowSize.width = 800
    const narrow = mountScreen(framed(root))
    expect(await narrow.findByTestId('app-sections')).toBeTruthy()
    expect(narrow.queryByTestId('media-side-column')).toBeNull()
  })

  it('a window made narrow stays on the section the column was on', async () => {
    restoredSections.set('media', 'videos')
    const view = mountScreen(framed(root))
    fireEvent.click(await view.findByTestId('media-side-movies'))
    windowSize.width = 800
    act(() => view.again())
    expect(await view.findByTestId('app-sections')).toBeTruthy()
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
  })

  it('the player has the whole window: no column while it is on top', async () => {
    let leave = (): void => undefined
    function Player(): null {
      const [on, setOn] = useState(true)
      leave = () => setOn(false)
      useMediaImmersive(on)
      return null
    }
    const view = mountScreen(framed(createElement(Player)))
    await waitFor(() => expect(view.queryByTestId('media-side-column')).toBeNull())
    act(() => leave())
    expect(await view.findByTestId('media-side-column')).toBeTruthy()
  })

  it('the width of a page is what the column leaves', async () => {
    let width = 0
    function Probe(): null {
      width = useMediaFrame().contentWidth
      return null
    }
    mountScreen(framed(createElement(Probe)))
    await waitFor(() => expect(width).toBe(1440 - 220))
  })
})

describe('popToRoot', () => {
  const stack = (held: boolean) => {
    const sent: unknown[] = []
    let depth = 3
    return {
      sent,
      isReady: () => true,
      canGoBack: () => depth > 0,
      goBack: () => void (depth -= 1),
      dispatch: (action: unknown) => {
        sent.push(action)
        if (!held) depth = 0
      },
    }
  }

  it('leaves every screen in one action, and does nothing at the root', () => {
    const nav = stack(false)
    expect(popToRoot(nav)).toBe(true)
    expect(popToRoot(nav)).toBe(true)
    expect(nav.sent).toEqual([{ type: 'POP_TO_TOP' }])
    expect(popToRoot(null)).toBe(true)
  })

  it('says so when a page holds', () => {
    expect(popToRoot(stack(true))).toBe(false)
  })
})
