/**
 * Fixture page for the primitives that render through the Selector rule
 * (`Select`, `OptionSelect`, `MultiSelectDropdown`, `Dropdown`, `KebabMenu`).
 * Not an admin route: `ui:shots` mounts it for `/select-primitives-preview`.
 * `?scene=form|table|dialog|source|kebab|multi` picks one surface (`&lng=it` for Italian); shoot it
 * with `--step click:[data-testid=scene-trigger]` for the open list (the
 * dialog scene needs `click:[data-testid=open-dialog]` first). Invented data.
 */
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  KebabMenu,
  MultiSelectDropdown,
  OptionSelect,
  Select,
  SettingRow,
  ThemeProvider,
} from '@dominevo/ui-library'
import { AdminUiTextProvider } from '@admin/i18n/AdminUiTextProvider'
import i18n from 'i18next'
import { Copy, Pencil, Trash2 } from 'lucide-react'
import { type ReactElement, useState } from 'react'

const MODES = [
  { value: 'auto', label: 'Automatic' },
  { value: 'manual', label: 'Manual' },
  { value: 'off', label: 'Off', disabled: true },
]

const DEVICES = Array.from({ length: 12 }, (_, i) => ({
  value: `d${String(i)}`,
  label: `Dryer sensor ${String(i + 1)}`,
}))

const TYPES = [
  { id: 'camera', label: 'Camera' },
  { id: 'sensor', label: 'Sensor' },
  { id: 'switch', label: 'Switch' },
  { id: 'lock', label: 'Lock' },
]

function Scene({ id }: { id: string }): ReactElement {
  const [mode, setMode] = useState('auto')
  const [zone, setZone] = useState('manual')
  const [types, setTypes] = useState<readonly string[]>(['camera'])
  const [device, setDevice] = useState('')
  const [open, setOpen] = useState(false)
  if (id === 'table') {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectDropdown label="Type" options={TYPES} selected={types} onChange={setTypes} />
          <div className="w-40">
            <Select
              aria-label="Status"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              options={MODES}
              data-testid="scene-trigger"
            />
          </div>
        </div>
        <table className="w-full text-left text-body">
          <tbody>
            {['Front door', 'Garden'].map((n) => (
              <tr key={n} className="border-b border-border">
                <td className="py-2">{n}</td>
                <td className="py-2">
                  <Select
                    bare
                    aria-label={`${n} mode`}
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    options={MODES}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  if (id === 'dialog') {
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          data-testid="open-dialog"
          className="rounded-md border border-border px-3 py-1.5 text-body"
        >
          Open dialog
        </DialogTrigger>
        <DialogContent placement="sheet-on-mobile">
          <DialogHeader>
            <DialogTitle>Edit schedule</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <Select
              aria-label="Mode"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              options={MODES}
              data-testid="scene-trigger"
            />
            <OptionSelect
              mode="single"
              label="Device"
              options={DEVICES}
              value={device}
              onChange={setDevice}
            />
          </DialogBody>
        </DialogContent>
      </Dialog>
    )
  }
  if (id === 'source') {
    return (
      <div className="flex flex-col gap-3">
        <OptionSelect
          mode="multi"
          label="Source devices"
          options={DEVICES}
          value={types}
          onChange={setTypes}
          testId="scene-trigger"
        />
      </div>
    )
  }
  if (id === 'kebab') {
    return (
      <div className="flex items-center gap-2">
        <span className="text-body">Front door</span>
        <div data-testid="scene-trigger-wrap">
          <KebabMenu
            items={[
              { id: 'rename', label: 'Rename', icon: Pencil, onClick: () => undefined },
              {
                id: 'dup',
                label: 'Duplicate',
                icon: Copy,
                onClick: () => undefined,
                description: 'Same settings, new name',
              },
              {
                id: 'rm',
                label: 'Delete',
                icon: Trash2,
                danger: true,
                separatorBefore: true,
                onClick: () => undefined,
              },
            ]}
            triggerClassName="scene-trigger"
          />
        </div>
      </div>
    )
  }
  if (id === 'multi') {
    return (
      <MultiSelectDropdown label="Types" options={TYPES} selected={types} onChange={setTypes} />
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <SettingRow label="Mode">
        <div className="w-44">
          <Select
            aria-label="Mode"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            options={MODES}
            data-testid="scene-trigger"
          />
        </div>
      </SettingRow>
      <SettingRow label="Device">
        <div className="w-44">
          <OptionSelect
            mode="single"
            singleDisplay="field"
            options={DEVICES}
            value={device}
            onChange={setDevice}
            placeholder="Choose"
          />
        </div>
      </SettingRow>
    </div>
  )
}

export function SelectPrimitivesPreview(): ReactElement {
  const params = new URLSearchParams(window.location.search)
  const scene = params.get('scene') ?? 'form'
  // `?lng=it` shows the sheet strings in the admin's language.
  const lng = params.get('lng')
  if (lng !== null && i18n.language !== lng) void i18n.changeLanguage(lng)
  return (
    <ThemeProvider>
      <AdminUiTextProvider>
        <div className="min-h-dvh bg-background p-4 text-foreground">
          <h1 className="mb-4 text-title font-medium">Select primitives · {scene}</h1>
          <Scene id={scene} />
        </div>
      </AdminUiTextProvider>
    </ThemeProvider>
  )
}
