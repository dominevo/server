// @vitest-environment jsdom
/** Back puts the home where it was: a browser forgets the offset of a page the stack covers. */
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useKeptScroll } from '../use-kept-scroll.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { Platform } from './host-stubs/react-native.js'

const at = (y: number) => ({ nativeEvent: { contentOffset: { y } } })

function mount() {
  const scrollTo = vi.fn()
  const hook = renderHook(() => useKeptScroll())
  hook.result.current.ref.current = { scrollTo }
  const focus = (focused: boolean): void => {
    fakeHost.focused = focused
    hook.rerender()
  }
  return { hook, scrollTo, focus }
}
const frame = (): Promise<void> => new Promise((done) => setTimeout(done, 40))

beforeEach(() => {
  Platform.OS = 'web'
  fakeHost.focused = true
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  fakeHost.focused = true
})

describe('the scroll of a page the stack covers', () => {
  it('comes back to where it was, not to the zero the browser reports', async () => {
    const { hook, scrollTo, focus } = mount()
    hook.result.current.onScroll(at(500))
    focus(false)
    hook.result.current.onScroll(at(0))
    focus(true)
    hook.result.current.onScroll(at(0))
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 500, animated: false }))
    // and follows the person again afterwards
    hook.result.current.onScroll(at(120))
    focus(false)
    focus(true)
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ y: 120, animated: false }))
  })

  it('moves nothing when the page opens, nor on a phone app', async () => {
    const opened = mount()
    await frame()
    expect(opened.scrollTo).not.toHaveBeenCalled()
    Platform.OS = 'ios'
    const native = mount()
    native.hook.result.current.onScroll(at(500))
    native.focus(false)
    native.focus(true)
    await frame()
    expect(native.scrollTo).not.toHaveBeenCalled()
  })
})
