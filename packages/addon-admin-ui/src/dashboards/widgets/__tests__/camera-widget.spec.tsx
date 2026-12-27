/** A camera on a page: when its still is asked, in which width, and what the live view mounts. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { camera, offline } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { CameraWidget } from '../CameraWidget'
import { STILL_EVERY_MS, stillWidth } from '../use-still'

vi.mock('../CameraLive', () => ({ CameraLive: () => <p>live view</p> }))

const nothing = (): void => undefined
const fetched = vi.fn<(address: string, init: RequestInit) => Promise<Response>>()
const given: string[] = []
const takenBack: string[] = []
let seen: (onScreen: boolean) => void = nothing

class FakeIntersection {
  constructor(tell: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {
    seen = (isIntersecting) => act(() => tell([{ isIntersecting }]))
  }
  observe(): void {}
  disconnect(): void {}
}

const passes = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

function see(visibility: DocumentVisibilityState): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
  act(() => void document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
}

function page(tile = camera(101), connected = true) {
  const tiles: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale: false,
    connected,
    reload: nothing,
    replace: nothing,
    settle: nothing,
  }
  return (
    <PageTilesContext.Provider value={tiles}>
      <CameraWidget widget={widget('camera01', 'camera', [101])} />
    </PageTilesContext.Provider>
  )
}

async function open(tile = camera(101), connected = true) {
  const view = render(page(tile, connected))
  seen(true)
  await passes(0)
  return view
}

const still = (etag: string): Response =>
  new Response(new Blob(['x']), { status: 200, headers: { etag } })

beforeEach(() => {
  vi.useFakeTimers()
  given.length = 0
  takenBack.length = 0
  fetched.mockReset().mockImplementation(async () => still(`"${fetched.mock.calls.length}"`))
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('IntersectionObserver', FakeIntersection)
  vi.stubGlobal('devicePixelRatio', 1)
  URL.createObjectURL = () => {
    given.push(`blob:${given.length + 1}`)
    return given[given.length - 1] ?? ''
  }
  URL.revokeObjectURL = (address) => void takenBack.push(address)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 300, 160),
  )
})
afterEach(() => {
  see('visible')
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('CameraWidget', () => {
  it('asks one address again and again, so the hub can answer "not changed"', async () => {
    await open()
    await passes(STILL_EVERY_MS * 2)
    const addresses = fetched.mock.calls.map(([address]) => address)
    expect(addresses).toHaveLength(3)
    expect(new Set(addresses)).toEqual(new Set(['/addon/snapshot/media/101.jpg?w=320']))
    expect(fetched.mock.lastCall?.[1].cache).toBe('no-cache')
    expect(screen.getByRole('img').getAttribute('src')).toBe('blob:3')
    expect(takenBack).toEqual(['blob:1', 'blob:2'])
  })

  it('does not claim to know how the camera is while the hub is away', async () => {
    const dot = (view: Awaited<ReturnType<typeof open>>) =>
      view.container.querySelector('[data-camera-state]')
    const there = dot(await open())
    expect(there?.getAttribute('data-camera-state')).not.toBe('unknown')
    cleanup()
    const away = dot(await open(camera(101), false))
    expect(away?.getAttribute('data-camera-state')).toBe('unknown')
    expect(away?.className).toContain('border-neutral-on')
    expect(away?.className).not.toContain('bg-success')
  })

  it('keeps the picture that did not change', async () => {
    fetched.mockImplementation(async () => still('"same"'))
    await open()
    await passes(STILL_EVERY_MS)
    expect(fetched).toHaveBeenCalledTimes(2)
    expect(given).toEqual(['blob:1'])
  })

  it('asks nothing while the page is hidden, and once when it is seen again', async () => {
    await open()
    see('hidden')
    await passes(STILL_EVERY_MS * 3)
    expect(fetched).toHaveBeenCalledTimes(1)
    see('visible')
    await passes(0)
    expect(fetched).toHaveBeenCalledTimes(2)
  })

  it('asks nothing while it is scrolled away', async () => {
    await open()
    seen(false)
    await passes(STILL_EVERY_MS * 3)
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('img')).toBeTruthy()
  })

  it('asks a camera that is away for one still only', async () => {
    await open(offline(101, 'Entrance'))
    await passes(STILL_EVERY_MS * 3)
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it('asks it for one still only also while the hub is away', async () => {
    const { container } = await open(offline(101, 'Entrance'), false)
    await passes(STILL_EVERY_MS * 3)
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-camera-state="unknown"]')).toBeTruthy()
  })

  it('asks again when the hub is back, but only for the still it did not get', async () => {
    fetched.mockImplementationOnce(async () => Promise.reject(new TypeError('no hub')))
    const away = offline(101, 'Entrance')
    const { rerender } = await open(away, false)
    expect(screen.getByText('No picture')).toBeTruthy()
    rerender(page(away, true))
    await passes(0)
    expect(fetched).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('img')).toBeTruthy()
    rerender(page(away, false))
    rerender(page(away, true))
    await passes(STILL_EVERY_MS)
    expect(fetched).toHaveBeenCalledTimes(2)
  })

  it('opens the live view, and asks no still under it', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Entrance/ }))
    await passes(STILL_EVERY_MS * 3)
    expect(screen.getByText('live view')).toBeTruthy()
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it('says that there is no picture, and leaves nothing running when it goes', async () => {
    fetched.mockImplementation(async () => new Response(null, { status: 404 }))
    const { unmount } = await open()
    expect(screen.getByText('No picture')).toBeTruthy()
    unmount()
    await passes(STILL_EVERY_MS * 3)
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ width: 300, height: 160 }, 1, 320],
    [{ width: 300, height: 160 }, 2, 640],
    [{ width: 100, height: 300 }, 1, 640],
    [{ width: 1400, height: 600 }, 2, 960],
  ])('fits %o at %d to %d px', (size, ratio, width) => {
    expect(stillWidth(size, ratio)).toBe(width)
  })
})
