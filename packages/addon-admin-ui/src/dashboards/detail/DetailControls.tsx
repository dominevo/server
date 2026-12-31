/** The controls of a row, drawn from what the hub offers: nothing here knows a device type. */
import type { DetailControl, DeviceTile } from '@dominevo/types'
import { Button, Input, Select, Switch, ValueBar } from '@dominevo/ui-library'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { askOfAction, askOfToggle, movesByNumber } from '../model/detail-asks'
import { withUnit } from '../model/tenths'
import { useIcon } from '../widgets/TileFrame'
import type { TileAsk, TileCommands } from '../widgets/use-tile-commands'

type ControlOf<K extends DetailControl['kind']> = Extract<DetailControl, { readonly kind: K }>

interface PartProps<K extends DetailControl['kind']> {
  readonly control: ControlOf<K>
  readonly tile: DeviceTile
  readonly commands: TileCommands
}

const via = (control: string): TileAsk['command'] => ({ via: 'control', control })

function ActionPart({ control, tile, commands }: PartProps<'action'>): ReactNode {
  const Icon = useIcon(control.icon)
  return (
    <Button
      type="button"
      variant={control.emphasis === 'primary' ? 'primary' : 'outline'}
      disabled={commands.blocked}
      className="min-h-11"
      onClick={() =>
        void commands.ask({
          command: via(control.id),
          label: control.label.text,
          confirm: askOfAction(tile, control),
        })
      }
    >
      <Icon className="size-4" aria-hidden />
      {control.label.text}
    </Button>
  )
}

function TogglePart({ control, tile, commands }: PartProps<'toggle'>): ReactNode {
  const label = control.label.text
  const set = (value: 'on' | 'off'): void =>
    void commands.ask({
      command: via(control.id),
      label,
      value,
      confirm: value === 'on' ? askOfToggle(tile, control) : null,
    })
  return (
    <div className="flex min-h-11 w-full items-center justify-between gap-3">
      <span className="text-sm text-foreground">{label}</span>
      <Switch
        aria-label={label}
        checked={control.on === true}
        disabled={commands.blocked}
        className="min-h-11 min-w-11 justify-end disabled:opacity-50"
        // save-discard: a live device control, it acts at once
        onCheckedChange={(on) => set(on ? 'on' : 'off')}
      />
    </div>
  )
}

function SliderPart({ control, tile, commands }: PartProps<'slider'>): ReactNode {
  const language = useTranslation().i18n.language
  const { id, label, value, min, max, step, unit } = control
  const words = (shown: number | null): string => withUnit(shown, unit, language)
  const caption = (shown: number | null): ReactNode => (
    <span className="flex justify-between gap-3 text-sm">
      <span className="text-foreground">{label.text}</span>
      <span className="tabular-nums text-foreground-muted">{words(shown)}</span>
    </span>
  )
  // A position of a way in is only shown: it opens and closes with its own question.
  if (!movesByNumber(tile)) return <div className="w-full">{caption(value)}</div>
  return (
    <div className="flex w-full flex-col gap-1.5">
      {caption(value)}
      <ValueBar
        ariaLabel={label.text}
        value={value}
        min={min}
        max={max}
        step={step}
        valueText={words}
        disabled={commands.blocked}
        onCommit={(next) => commands.ask({ command: via(id), label: label.text, value: next })}
      />
    </div>
  )
}

function PickerPart({ control, commands }: PartProps<'picker'>): ReactNode {
  const { id, label, current, options } = control
  return (
    <div className="flex min-h-11 w-full items-center justify-between gap-3">
      <span className="text-sm text-foreground">{label.text}</span>
      <Select
        aria-label={label.text}
        wrapperClassName="relative w-44 max-w-1/2"
        value={current ?? ''}
        placeholder="—"
        disabled={commands.blocked}
        options={options.map((option) => ({ value: option.value, label: option.label.text }))}
        // save-discard: a live device control, it acts at once
        onChange={(event) =>
          void commands.ask({ command: via(id), label: label.text, value: event.target.value })
        }
      />
    </div>
  )
}

/** What is typed is sent by its button only. */
function TypedPart({ control, commands }: PartProps<'number' | 'text'>): ReactNode {
  const { t } = useTranslation()
  const { id, label, value, kind } = control
  const [typed, setTyped] = useState<string | null>(null)
  const shown = typed ?? (value === null ? '' : String(value))
  const wanted = kind === 'number' ? Number(shown) : shown
  const valid = typed !== null && typed.trim() !== '' && !Number.isNaN(wanted)
  const send = (event: FormEvent): void => {
    event.preventDefault()
    if (!valid) return
    void commands
      .ask({ command: via(id), label: label.text, value: wanted })
      .then((ran) => ran && setTyped(null))
  }
  return (
    <form className="flex w-full items-end gap-2" onSubmit={send}>
      <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm text-foreground">
        {kind === 'number' && control.unit !== '' ? `${label.text} (${control.unit})` : label.text}
        <Input
          type={kind}
          {...(kind === 'number' && { step: control.step ?? 'any', inputMode: 'decimal' })}
          value={shown}
          className="min-h-11"
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      <Button type="submit" className="min-h-11" disabled={!valid || commands.blocked}>
        {t('dashboards.detail.set')}
      </Button>
    </form>
  )
}

export interface DetailControlPartProps {
  readonly control: DetailControl
  readonly tile: DeviceTile
  readonly commands: TileCommands
}

export function DetailControlPart({ control, ...rest }: DetailControlPartProps): ReactNode {
  switch (control.kind) {
    case 'action':
      return <ActionPart control={control} {...rest} />
    case 'toggle':
      return <TogglePart control={control} {...rest} />
    case 'slider':
      return <SliderPart control={control} {...rest} />
    case 'picker':
      return <PickerPart control={control} {...rest} />
    case 'number':
    case 'text':
      return <TypedPart control={control} {...rest} />
  }
}
