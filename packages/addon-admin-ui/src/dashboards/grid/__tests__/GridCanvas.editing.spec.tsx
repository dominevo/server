/** What an editor adds to the grid: free places, a widget dragged in, actions over the selected one. */
import type { DashboardBreakpoint } from '@dominevo/types/client'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GridSize } from '../../model/layout'
import type { GridAdditions, GridCanvasHandle, GridCanvasProps } from '../GridCanvas'
import { drawCanvasAt1182, find, finger, frame, Host, mouse } from './grid-host'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const additions = {
  onDrop: vi.fn<GridAdditions['onDrop']>(),
  onAddWidget: vi.fn<GridAdditions['onAddWidget']>(),
  onAddSection: vi.fn<GridAdditions['onAddSection']>(),
}
const onOffer = vi.fn()

type EditorProps = Partial<GridCanvasProps> & { readonly offered?: GridSize }

function Editor({ offered = { w: 3, h: 1 }, ...props }: EditorProps): ReactElement {
  const grid = useRef<GridCanvasHandle>(null)
  return (
    <>
      <button
        type="button"
        onClick={onOffer}
        onPointerDown={(event) =>
          grid.current?.grabNew(event, { offer: 'camera', label: 'Camera', size: offered })
        }
      >
        Camera
      </button>
      <Host ref={grid} additions={additions} {...props} />
    </>
  )
}

const offer = (): HTMLElement => screen.getByRole('button', { name: 'Camera' })
const at = (x: number, y: number) => ({ clientX: x, clientY: y })

beforeEach(drawCanvasAt1182)
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('a widget dragged in from outside', () => {
  it('is reported with the cells it was let go on, and lands there while it is dragged', () => {
    render(<Editor />)
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(150, 100) })
    expect(find('[data-new-widget]').textContent).toBe('Camera')
    // What it lands on makes room at once.
    expect(frame('tile0101').style.top).not.toBe('49px')
    fireEvent.pointerUp(window, { ...mouse, ...at(150, 100) })
    expect(additions.onDrop).toHaveBeenCalledExactlyOnceWith('camera', 'kitchen1', {
      x: 0,
      y: 0,
      w: 3,
      h: 1,
    })
    expect(document.querySelector('[data-new-widget]')).toBeNull()
  })

  it('takes the free row of the last section', () => {
    render(<Editor />)
    const free = screen.getByRole('button', { name: 'dashboards.edit.dragHere' })
    const y = Number.parseFloat(free.style.top) + 40
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(150, y) })
    fireEvent.pointerUp(window, { ...mouse, ...at(150, y) })
    expect(additions.onDrop).toHaveBeenCalledWith('camera', 'hallway3', { x: 0, y: 1, w: 3, h: 1 })
  })

  it('let go outside every section, or given up with Escape, is not added', () => {
    render(<Editor />)
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(150, 100) })
    fireEvent.pointerMove(window, { ...mouse, ...at(1290, 100) })
    fireEvent.pointerUp(window, { ...mouse, ...at(1290, 100) })
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(150, 100) })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(additions.onDrop).not.toHaveBeenCalled()
  })

  it('the click that ends the drag does not press what it came from; the next one does', () => {
    render(<Editor />)
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(1290, 80) })
    fireEvent.pointerUp(window, { ...mouse, ...at(1290, 80) })
    fireEvent.click(offer(), { detail: 1 })
    expect(onOffer).not.toHaveBeenCalled()
    fireEvent.click(offer(), { detail: 1 })
    expect(onOffer).toHaveBeenCalledOnce()
  })

  it('a finger drags it at once: its grip has nothing to scroll', () => {
    render(<Editor />)
    fireEvent.pointerDown(offer(), { ...finger, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...finger, ...at(150, 100) })
    fireEvent.pointerUp(window, { ...finger, ...at(150, 100) })
    expect(additions.onDrop).toHaveBeenCalledOnce()
  })

  it('is drawn as wide as the section it is over, when that is narrower', () => {
    const width = (): number => Number.parseFloat(find('[data-new-widget]').style.width)
    render(<Editor offered={{ w: 12, h: 1 }} />)
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(1290, 100) })
    const alone = width()
    fireEvent.pointerMove(window, { ...mouse, ...at(150, 100) })
    expect(width()).toBeLessThan(alone * 0.6)
  })

  it('goes on a page without sections too', () => {
    render(<Editor sections={[]} />)
    fireEvent.pointerDown(offer(), { ...mouse, ...at(1300, 60) })
    fireEvent.pointerMove(window, { ...mouse, ...at(150, 100) })
    fireEvent.pointerUp(window, { ...mouse, ...at(150, 100) })
    expect(additions.onDrop).toHaveBeenCalledWith('camera', null, { x: 0, y: 0, w: 3, h: 1 })
  })
})

describe('free places', () => {
  it('a row under the last section, and a section beside it as tall as it', () => {
    render(<Editor />)
    fireEvent.click(screen.getByRole('button', { name: 'dashboards.edit.dragHere' }))
    expect(additions.onAddWidget).toHaveBeenCalledExactlyOnceWith('hallway3')
    const section = screen.getByRole('button', { name: 'dashboards.edit.newSection' })
    fireEvent.click(section)
    expect(additions.onAddSection).toHaveBeenCalledOnce()
    const kitchen = find('[data-section-box="kitchen1"]')
    expect([section.style.top, section.style.height]).toEqual([
      kitchen.style.top,
      kitchen.style.height,
    ])
  })

  it('a new section goes under the others, also when an empty row was stored between two', () => {
    const wide = (id: string, y: number) => ({
      id,
      x: 0,
      y,
      w: 12,
      widgets: [{ id: `tile-${id}`, x: 0, y: 0, w: 3, h: 1 }],
    })
    render(<Editor sections={[wide('kitchen1', 0), wide('hallway3', 2)]} />)
    const px = (value: string): number => Number.parseFloat(value)
    const section = screen.getByRole('button', { name: 'dashboards.edit.newSection' })
    const last = find('[data-section-box="hallway3"]')
    expect(px(section.style.top)).toBeGreaterThan(px(last.style.top) + px(last.style.height))
  })

  const phone: DashboardBreakpoint = 'phone'

  it('on a phone only an empty section has one', () => {
    const full = {
      id: 'kitchen1',
      x: 0,
      y: 0,
      w: 4,
      widgets: [{ id: 'tile0101', x: 0, y: 0, w: 2, h: 1 }],
    }
    const empty = { id: 'hallway3', x: 0, y: 1, w: 4, widgets: [] }
    const { rerender } = render(<Editor breakpoint={phone} sections={[full]} />)
    expect(screen.queryByRole('button', { name: /dashboards.edit/ })).toBeNull()
    rerender(<Editor breakpoint={phone} sections={[full, empty]} />)
    fireEvent.click(screen.getByRole('button', { name: 'dashboards.edit.addHere' }))
    expect(additions.onAddWidget).toHaveBeenCalledWith('hallway3')
  })

  it('has none in view mode', () => {
    render(<Editor editing={false} />)
    expect(screen.queryByRole('button', { name: /dashboards.edit/ })).toBeNull()
  })
})

describe('widgets while editing', () => {
  const remove = vi.fn()
  const actions = (id: string): ReactElement => (
    <button type="button" onClick={() => remove(id)}>
      Delete
    </button>
  )

  it('what they draw is inert, and only then', () => {
    const { rerender } = render(<Host />)
    const drawn = (): Element | null => frame('tile0102').querySelector('[inert]')
    expect(drawn()?.textContent).toContain('tile0102')
    rerender(<Host editing={false} />)
    expect(drawn()).toBeNull()
  })

  it('the selected one has the actions, which neither select nor drag it', () => {
    const onSelect = vi.fn()
    const onMoveWidget = vi.fn()
    render(<Host renderWidgetActions={actions} onSelect={onSelect} onMoveWidget={onMoveWidget} />)
    const button = screen.getByRole('button', { name: 'Delete' })
    expect(frame('tile0101').contains(button)).toBe(true)
    expect(button.closest('[inert]')).toBeNull()
    fireEvent.pointerDown(button, { ...mouse, ...at(280, 120) })
    fireEvent.pointerMove(window, { ...mouse, ...at(700, 120) })
    fireEvent.pointerUp(window, { ...mouse, ...at(700, 120) })
    expect(onMoveWidget).not.toHaveBeenCalled()
    fireEvent.click(button, { detail: 1 })
    expect(remove).toHaveBeenCalledExactlyOnceWith('tile0101')
    expect(onSelect).not.toHaveBeenCalled()
  })
})
