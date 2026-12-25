/** A canvas with two sections and three widgets, wired to the layout model, for the specs of the grid. */
import type { DashboardPage, GridItem, SectionPos } from '@dominevo/types/client'
import { type ReactElement, useState } from 'react'
import { vi } from 'vitest'
import { layoutFor } from '../../model/derive'
import { moveWidget } from '../../model/edit-layout'
import { GridCanvas, type GridCanvasProps } from '../GridCanvas'

const at = (id: string, x: number, y: number, w: number, h: number): GridItem => ({
  id,
  x,
  y,
  w,
  h,
})

const SECTIONS: SectionPos[] = [
  {
    id: 'kitchen1',
    x: 0,
    y: 0,
    w: 6,
    widgets: [at('tile0101', 0, 0, 3, 1), at('tile0102', 3, 0, 3, 1)],
  },
  { id: 'hallway3', x: 0, y: 1, w: 6, widgets: [at('tile0103', 0, 0, 3, 1)] },
]

const PAGE: DashboardPage = {
  id: 'pagehome',
  title: 'Home',
  sections: SECTIONS.map(({ id, widgets }) => ({
    id,
    title: id,
    widgets: widgets.map((item) => ({
      id: item.id,
      source: 'core',
      widgetId: 'device-tile',
      devices: [101],
      config: {},
    })),
  })),
  layouts: { desktop: { sections: SECTIONS } },
}

interface CounterProps {
  readonly id: string
}

function Counter({ id }: CounterProps): ReactElement {
  const [taps, setTaps] = useState(0)
  return (
    <button type="button" onClick={() => setTaps(taps + 1)}>
      {id} {taps}
    </button>
  )
}

export const spies = {
  onSelect: vi.fn(),
  onMoveWidget: vi.fn(),
  onResizeWidget: vi.fn(),
  onMoveSection: vi.fn(),
  onResizeSection: vi.fn(),
}

/** Only the first section has a title. */
export function Host(props: Partial<GridCanvasProps>): ReactElement {
  const [page, setPage] = useState(PAGE)
  return (
    <GridCanvas
      sections={layoutFor(page, 'desktop').layout.sections}
      breakpoint="desktop"
      editing
      selectedId="tile0101"
      {...spies}
      onMoveWidget={(id, sectionId, rect) => {
        spies.onMoveWidget(id, sectionId, rect)
        setPage(moveWidget(page, 'desktop', id, sectionId, rect))
      }}
      widgetName={(id) => `Name of ${id}`}
      sectionTitle={(id) => (id === 'kitchen1' ? 'Kitchen' : '')}
      renderWidget={(id) => <Counter id={id} />}
      renderSectionHeader={(id) => <span>{id}</span>}
      {...props}
    />
  )
}

export function find(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`${selector} is not drawn`)
  return found
}

export const frame = (id: string): HTMLElement => find(`[data-widget-id="${id}"]`)

export const mouse = {
  pointerId: 1,
  pointerType: 'mouse',
  isPrimary: true,
  button: 0,
  buttons: 1,
}
export const finger = { ...mouse, pointerType: 'touch' }

export function drawCanvasAt1182(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1182, 400),
  )
}
