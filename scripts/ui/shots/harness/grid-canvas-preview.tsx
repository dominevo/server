/**
 * Fixture page for the dashboard grid. Not an admin route: the harness mounts it when the path is
 * `/grid-canvas-preview`. `scripts/ui/shots/grid-canvas-check.ts` drives it.
 *
 *   ?mode=view   nothing can be edited
 *   ?select=<widget id>
 *
 * Every widget counts its own taps in React state, so a widget that was mounted again shows zero.
 * What the grid reports and the layout the model answers are in `#grid-facts`, as JSON.
 */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardWidget,
  type GridItem,
  type SectionPos,
} from '@dominevo/types/client'
import { Button, ThemeProvider } from '@dominevo/ui-library'
import { Camera, Lightbulb, MoreHorizontal, Sofa } from 'lucide-react'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { GridCanvas } from '../../../../packages/addon-admin-ui/src/dashboards/grid/GridCanvas'
import { breakpointOf } from '../../../../packages/addon-admin-ui/src/dashboards/model/breakpoints'
import { layoutFor } from '../../../../packages/addon-admin-ui/src/dashboards/model/derive'
import {
  moveSection,
  moveWidget,
  resizeSection,
  resizeWidget,
} from '../../../../packages/addon-admin-ui/src/dashboards/model/edit-layout'

const CAMERAS: ReadonlySet<string> = new Set(['tile0106'])

const at = (device: number, x: number, y: number, w: number, h: number): GridItem => ({
  id: `tile0${device}`,
  x,
  y,
  w,
  h,
})

const section = (
  id: string,
  x: number,
  y: number,
  w: number,
  widgets: GridItem[],
): SectionPos => ({ id, x, y, w, widgets })

const DESKTOP: SectionPos[] = [
  section('kitchen1', 0, 0, 6, [
    at(101, 0, 0, 3, 1),
    at(102, 3, 0, 3, 1),
    at(103, 0, 1, 3, 1),
    at(104, 3, 1, 3, 1),
    at(105, 0, 2, 6, 1),
  ]),
  section('roomtwo2', 6, 0, 6, [at(106, 0, 0, 6, 2), at(107, 0, 2, 6, 1)]),
  section('hallway3', 0, 3, 6, [at(108, 0, 0, 3, 1), at(109, 3, 0, 3, 1)]),
]

const TITLES: Readonly<Record<string, string>> = {
  kitchen1: 'Kitchen',
  roomtwo2: 'Room 2',
  hallway3: 'Hall',
}

const widget = ({ id }: GridItem): DashboardWidget => ({
  id,
  source: 'core',
  widgetId: CAMERAS.has(id) ? 'camera' : 'device-tile',
  devices: [Number(id.slice(5))],
  config: {},
})

const PHONE: SectionPos[] = [
  section('kitchen1', 0, 0, 4, [
    at(101, 0, 0, 2, 1),
    at(102, 2, 0, 2, 1),
    at(103, 0, 1, 2, 1),
    at(104, 2, 1, 2, 1),
    at(105, 0, 2, 4, 1),
  ]),
  section('roomtwo2', 0, 3, 4, [at(106, 0, 0, 4, 2), at(107, 0, 2, 4, 1)]),
  section('hallway3', 0, 6, 4, [at(108, 0, 0, 2, 1), at(109, 2, 0, 2, 1)]),
]

const PAGE: DashboardPage = {
  id: 'pagehome',
  title: 'Home',
  sections: DESKTOP.map(({ id, widgets }) => ({
    id,
    title: TITLES[id] ?? id,
    widgets: widgets.map(widget),
  })),
  layouts: { desktop: { sections: DESKTOP }, phone: { sections: PHONE } },
}

function Tile({ id }: { readonly id: string }): ReactElement {
  const [taps, setTaps] = useState(0)
  const camera = CAMERAS.has(id)
  const Icon = camera ? Camera : Lightbulb
  return (
    <div
      data-tile={id}
      className={`flex h-full flex-col justify-between rounded-2xl border border-border-subtle p-3 ${camera ? 'bg-surface-hover' : 'bg-surface'}`}
    >
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-lg bg-surface-hover text-foreground-muted">
          <Icon className="size-4.5" />
        </span>
        <span className="text-sm font-semibold text-foreground">Device {id.slice(5)}</span>
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="self-end"
        data-taps={taps}
        onClick={() => setTaps(taps + 1)}
      >
        Taps {taps}
      </Button>
    </div>
  )
}

function Preview(): ReactElement {
  const query = new URLSearchParams(window.location.search)
  const editing = query.get('mode') !== 'view'
  const [page, setPage] = useState(PAGE)
  const [calls, setCalls] = useState<readonly (readonly unknown[])[]>([])
  const [selectedId, setSelectedId] = useState(query.get('select'))
  const [breakpoint, setBreakpoint] = useState<DashboardBreakpoint | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = box.current
    if (!element) return undefined
    const observer = new ResizeObserver(() => setBreakpoint(breakpointOf(window.innerWidth)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const report = (name: string, args: readonly unknown[], next: DashboardPage): void => {
    setCalls((before) => [...before, [name, ...args]])
    setPage(next)
  }
  const { layout } = layoutFor(page, breakpoint ?? 'desktop')

  return (
    <main className="min-h-screen bg-background px-3 py-4 sm:px-4">
      <div ref={box}>
        {breakpoint && (
          <GridCanvas
            sections={layout.sections}
            breakpoint={breakpoint}
            editing={editing}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onMoveWidget={(id, to, rect) =>
              report('moveWidget', [id, to, rect], moveWidget(page, breakpoint, id, to, rect))
            }
            onResizeWidget={(id, rect) =>
              report('resizeWidget', [id, rect], resizeWidget(page, breakpoint, id, rect))
            }
            onMoveSection={(id, rect) =>
              report('moveSection', [id, rect], moveSection(page, breakpoint, id, rect))
            }
            onResizeSection={(id, rect) =>
              report('resizeSection', [id, rect], resizeSection(page, breakpoint, id, rect))
            }
            widgetName={(id) => `Device ${id.slice(5)}`}
            sectionTitle={(id) => TITLES[id] ?? ''}
            renderWidget={(id) => <Tile id={id} />}
            renderSectionHeader={(id) => (
              <div className="flex h-full items-center gap-2 text-foreground">
                <Sofa className="size-4.5 text-foreground-muted" />
                <span className="flex-1 text-sm font-semibold">{TITLES[id]}</span>
                {editing && <MoreHorizontal className="size-4.5 text-foreground-muted" />}
              </div>
            )}
          />
        )}
      </div>
      {/* Room to scroll, so a swipe that scrolls can be told from one that does not. */}
      <div className="h-96" />
      <output id="grid-facts" hidden>
        {JSON.stringify({
          columns: breakpoint && DASHBOARD_COLUMNS[breakpoint],
          selectedId,
          calls,
          sections: layout.sections,
        })}
      </output>
    </main>
  )
}

export function GridCanvasPreview(): ReactElement {
  return (
    <ThemeProvider>
      <Preview />
    </ThemeProvider>
  )
}
