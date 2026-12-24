/** What is measured is the element of now, also when it came late or was put back. */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useElementSize } from '../use-element-size'

const watched = new Set<Element>()
class FakeObserver {
  private readonly mine = new Set<Element>()
  constructor(private readonly tell: () => void) {
    observers.add(this)
  }
  observe(element: Element): void {
    this.mine.add(element)
    watched.add(element)
  }
  disconnect(): void {
    for (const element of this.mine) watched.delete(element)
    observers.delete(this)
  }
  unobserve(): void {}
  fire(): void {
    this.tell()
  }
}
const observers = new Set<FakeObserver>()
let width = 300

function Measured({ shown }: { readonly shown: boolean }) {
  const { ref, size } = useElementSize<HTMLDivElement>()
  return (
    <>
      <output>{size === null ? 'not measured' : String(size.width)}</output>
      {shown && <div ref={ref} data-testid="box" />}
    </>
  )
}

beforeEach(() => {
  width = 300
  vi.stubGlobal('ResizeObserver', FakeObserver)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, width, 94),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useElementSize', () => {
  it('measures an element that was not there at first', () => {
    const { getByRole, rerender } = render(<Measured shown={false} />)
    expect(getByRole('status').textContent).toBe('not measured')
    rerender(<Measured shown />)
    expect(getByRole('status').textContent).toBe('300')
  })

  it('follows the new element after it went and came back, and forgets the old one', () => {
    const { getByRole, getByTestId, rerender, unmount } = render(<Measured shown />)
    rerender(<Measured shown={false} />)
    expect(watched.size).toBe(0)
    rerender(<Measured shown />)
    expect([...watched]).toEqual([getByTestId('box')])
    width = 180
    act(() => {
      for (const observer of observers) observer.fire()
    })
    expect(getByRole('status').textContent).toBe('180')
    unmount()
    expect(watched.size).toBe(0)
  })
})
