/**
 * Fixture page for `Selector`. Not an admin route: `ui:shots` mounts it for
 * `/selector-gallery-preview`; `?open=<id>` opens one selector so the sheet
 * (compact window) or the anchored popover (regular window) is what the shot
 * measures. Everything is invented data.
 */
import { Selector, ThemeProvider } from '@dominevo/ui-library'
import { type ReactElement, useState } from 'react'

const CAMERAS = [
  { value: 'front', label: 'Front door', count: 12 },
  { value: 'garden', label: 'Garden', count: 4 },
  { value: 'garage', label: 'Garage', detail: 'Side entrance', count: 0 },
  { value: 'yard', label: 'Back yard', count: 7 },
  { value: 'hall', label: 'Hall', disabled: true },
]

const MANY = Array.from({ length: 40 }, (_, i) => ({
  value: `device-${String(i)}`,
  label: `Device ${String(i + 1)}`,
}))

const KINDS = [
  {
    value: 'motion',
    label: 'Motion',
    children: [
      { value: 'motion-person', label: 'Person' },
      { value: 'motion-vehicle', label: 'Vehicle' },
      { value: 'motion-animal', label: 'Animal' },
    ],
  },
  { value: 'sound', label: 'Sound' },
  { value: 'doorbell', label: 'Doorbell' },
]

const ACTIONS = [
  { value: 'rename', label: 'Rename' },
  { value: 'move', label: 'Move to room' },
  { value: 'remove', label: 'Remove', tone: 'danger' as const },
]

const DAY_MS = 86_400_000
const FIXED_TODAY = new Date(2026, 11, 9, 14, 30).getTime()

function Cell({ title, children }: { title: string; children: ReactElement }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-caption uppercase tracking-wide text-foreground-subtle">{title}</span>
      {children}
    </div>
  )
}

function useOpenFlag(id: string): { open: boolean; onOpenChange: (open: boolean) => void } {
  const wanted = new URLSearchParams(window.location.search).get('open') === id
  const [open, setOpen] = useState(wanted)
  return { open, onOpenChange: setOpen }
}

export function SelectorGalleryPreview(): ReactElement {
  const [single, setSingle] = useState<string | null>('garden')
  const [pick, setPick] = useState<string | null>(null)
  const [multi, setMulti] = useState<readonly string[]>(['front'])
  const [tree, setTree] = useState<readonly string[]>(['motion-person'])
  const [date, setDate] = useState<number | null>(FIXED_TODAY)
  const [stamp, setStamp] = useState<number | null>(FIXED_TODAY - DAY_MS)
  const openSingle = useOpenFlag('single')
  const openSearch = useOpenFlag('single-search')
  const openMulti = useOpenFlag('multi')
  const openTree = useOpenFlag('multi-tree')
  const openMenu = useOpenFlag('menu')
  const openDate = useOpenFlag('date')
  const openStamp = useOpenFlag('datetime')
  const openLoading = useOpenFlag('loading')
  const openFailed = useOpenFlag('failed')

  return (
    <ThemeProvider>
      <div className="min-h-dvh bg-background p-4 text-foreground">
        <h1 className="mb-4 text-title font-medium">Selector</h1>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Cell title="single, field">
            <Selector
              kind="single"
              label="Camera"
              options={CAMERAS}
              value={single}
              onChange={setSingle}
              testId="gallery-single"
              {...openSingle}
            />
          </Cell>
          <Cell title="single, search (40 options)">
            <Selector
              kind="single"
              label="Device"
              placeholder="Choose a device"
              options={MANY}
              value={pick}
              onChange={setPick}
              testId="gallery-single-search"
              {...openSearch}
            />
          </Cell>
          <Cell title="multi, chip, filter (empty means all)">
            <Selector
              kind="multi"
              trigger="chip"
              label="Cameras"
              options={CAMERAS}
              value={multi}
              emptyMeans="all"
              onChange={setMulti}
              testId="gallery-multi"
              {...openMulti}
            />
          </Cell>
          <Cell title="multi, hierarchy (tri-state parent)">
            <Selector
              kind="multi"
              trigger="chip"
              label="Event kinds"
              options={KINDS}
              value={tree}
              emptyMeans="all"
              onChange={setTree}
              testId="gallery-multi-tree"
              {...openTree}
            />
          </Cell>
          <Cell title="menu, icon">
            <Selector
              kind="menu"
              label="Actions"
              options={ACTIONS}
              onAction={() => undefined}
              testId="gallery-menu"
              {...openMenu}
            />
          </Cell>
          <Cell title="date, chip, all dates allowed">
            <Selector
              kind="date"
              trigger="chip"
              label="Date"
              value={date}
              allowAll
              onChange={setDate}
              locale="en-GB"
              maxMs={FIXED_TODAY}
              testId="gallery-date"
              {...openDate}
            />
          </Cell>
          <Cell title="datetime, field">
            <Selector
              kind="datetime"
              trigger="field"
              label="From"
              value={stamp}
              onChange={setStamp}
              locale="en-GB"
              testId="gallery-datetime"
              {...openStamp}
            />
          </Cell>
          <Cell title="loading">
            <Selector
              kind="single"
              label="Loading source"
              state="loading"
              options={[]}
              value={null}
              onChange={() => undefined}
              testId="gallery-loading"
              {...openLoading}
            />
          </Cell>
          <Cell title="failed">
            <Selector
              kind="single"
              label="Failed source"
              state="failed"
              options={[]}
              value={null}
              onChange={() => undefined}
              onRetry={() => undefined}
              testId="gallery-failed"
              {...openFailed}
            />
          </Cell>
        </div>
      </div>
    </ThemeProvider>
  )
}
