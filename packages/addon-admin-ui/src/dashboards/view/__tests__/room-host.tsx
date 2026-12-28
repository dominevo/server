/** What the specs of the widgets of a room share: a page with a few widgets, opened by a person. */
import type { DeviceTile, TileSections } from '@dominevo/types'
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import { act, fireEvent, screen } from '@testing-library/react'
import { at, pos } from '../../__fixtures__/documents'
import { createFakePort } from '../../data/fake-port'
import type { GridSize } from '../../model/layout'
import { openAt } from './view-host'

export const roomsWith = (deviceIds: number[], over: Partial<TileSections> = {}): TileSections => ({
  cameras: [],
  devices: deviceIds,
  locations: [{ id: 'living', name: 'Living room', icon: 'sofa', deviceIds }],
  containers: [],
  ...over,
})

/** Opens the page as somebody who is not an administrator and may only look at the dashboard. */
export const openWidget = (...widgets: DashboardWidget[]): Promise<void> =>
  openInCells({ w: 4, h: 2 }, ...widgets)

/** The same, each widget of that size. */
export async function openInCells(
  { w, h }: GridSize,
  ...widgets: DashboardWidget[]
): Promise<void> {
  const places = widgets.map(({ id }, i) => at(id, 0, i * h, w, h))
  const content: DashboardContent = {
    title: 'Our home',
    pages: [
      {
        id: 'pagehome',
        title: 'Home',
        sections: [{ id: 'section1', title: 'One', widgets }],
        layouts: { desktop: { sections: [pos('section1', 0, 0, 12, ...places)] } },
      },
    ],
  }
  const port = createFakePort({
    caller: 'alice',
    people: [{ id: 'alice', admin: true }, { id: 'bob' }],
  })
  const made = await port.create(content)
  if (made.status !== 'saved') throw new Error(made.code)
  await port.share({ id: 'dash1', userId: 'bob', level: 'view' })
  openAt('/dashboard/dash1', port.as('bob'))
  await screen.findByRole('heading', { name: 'One' })
}

/** The answer of the hub to a read of tiles: one it has no tile of is not for this person. */
export const tilesFrom =
  (tiles: () => readonly DeviceTile[]) =>
  async (input: unknown): Promise<unknown> => {
    const asked: unknown = typeof input === 'object' && input ? Reflect.get(input, 'deviceIds') : []
    const ids: readonly unknown[] = Array.isArray(asked) ? asked : []
    return {
      unchanged: false,
      revision: `r${Math.random()}`,
      tiles: ids.map((id) => tiles().find(({ authority }) => authority === id) ?? null),
    }
  }

/** The bar is 1000 px wide in these specs. */
export function slideTo(name: string, percent: number): void {
  const bar = screen.getByRole('slider', { name })
  const point = { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 50 }
  fireEvent.pointerDown(bar, { ...point, clientX: 100 })
  for (const step of [0.3, 0.6, 1]) {
    fireEvent.pointerMove(bar, { ...point, clientX: 100 + (percent * 10 - 100) * step })
  }
  fireEvent.pointerUp(bar, { ...point, clientX: percent * 10 })
}

export const settled = (): Promise<void> =>
  act(async () => void (await new Promise((done) => setTimeout(done))))
