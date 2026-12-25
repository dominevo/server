import { describe, expect, it, vi } from 'vitest'
import { bindBackgroundFlush, type VisibilitySource } from '../media-background-flush.js'

function fakes() {
  let appListener: (s: string) => void = () => undefined
  const remove = vi.fn()
  const appState = {
    addEventListener: (_t: 'change', l: (s: string) => void) => ((appListener = l), { remove }),
  }
  let visListener: () => void = () => undefined
  const doc: VisibilitySource & { visibilityState: string } = {
    visibilityState: 'visible',
    addEventListener: (_t, l) => void (visListener = l),
    removeEventListener: vi.fn(),
  }
  return { appState, doc, remove, app: (s: string) => appListener(s), vis: () => visListener() }
}

describe('bindBackgroundFlush', () => {
  it('native: background and inactive flush, active does not', () => {
    const f = fakes()
    const flush = vi.fn()
    bindBackgroundFlush({ appState: f.appState, document: null, flush })
    f.app('active')
    expect(flush).not.toHaveBeenCalled()
    f.app('background')
    f.app('inactive')
    expect(flush).toHaveBeenCalledTimes(2)
  })

  it('web: a hidden tab flushes, a visible one does not', () => {
    const f = fakes()
    const flush = vi.fn()
    bindBackgroundFlush({ appState: f.appState, document: f.doc, flush })
    f.vis()
    expect(flush).not.toHaveBeenCalled()
    f.doc.visibilityState = 'hidden'
    f.vis()
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('unsubscribes both sources', () => {
    const f = fakes()
    const off = bindBackgroundFlush({ appState: f.appState, document: f.doc, flush: vi.fn() })
    off()
    expect(f.remove).toHaveBeenCalled()
    expect(f.doc.removeEventListener).toHaveBeenCalled()
  })
})
