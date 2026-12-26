/**
 * The trailing value of a Sensor or model-drawn row, drawn from the projected row model
 * (`heroLayout.getRowModels`, D1023) — the same model the device page draws, so the
 * row and the card never disagree on what a device shows or what can be edited.
 *
 *   - a simple sensor: its measurement, through the operator's display resolution
 *     (unit preference, device override, role default, precision);
 *   - a control, button, script or automation device: its primary control and the
 *     extras the model names (a number field with or without bounds, a choice, a text
 *     field, a button, a switch). A number is shown and typed in the display unit and
 *     sent in the base unit, exactly as the control panel does;
 *   - a device with no control the row offers (a date, an update, an event source):
 *     the model's own status word, read-only.
 *
 * While the row model is unanswered nothing is drawn (not-yet-known never looks like
 * "no value", D315); a device the server has no row model for draws nothing either.
 */
import {
  DeviceType,
  heroArgsWithValue,
  type HeroAction,
  type HeroCall,
  type HeroConfirm,
  type HeroControl,
  type HeroMeasurement,
} from '@dominevo/types'
import { type ReactNode, useCallback, useState } from 'react'
import { useTrpcClient } from '../../contexts/system-context'
import { useUiText } from '../../contexts/ui-text'
import { useUnitPreferences } from '../../contexts/unit-preferences'
import { cn } from '../../lib/cn'
import { formatControlDateTime } from '../../lib/format-control-datetime'
import { Button } from '../../primitives/button'
import { Select } from '../../primitives/select'
import { Switch } from '../../primitives/switch'
import {
  controlQuantityOf,
  numericControlDisplay,
  NumericControl,
  TextControl,
} from '../device-controls/control-panel'
import { useAlertIfAvailable, useConfirmIfAvailable } from '../confirm-dialog'
import { callHeroAction } from '../hero-model/call-hero-action'
import { confirmCopy } from '../hero-model/confirm-copy'
import { type HeroLang, pickText } from '../hero-model/hero-model-view'
import {
  type ReadingDisplaySubject,
  useHeroLang,
  useMeasurementText,
} from '../hero-model/measurement-display'
import { TONE_CLASS } from '../hero-scene/scene-map'
import { formatNumeric } from '../../lib/format-numeric'
import type { DeviceItemDevice } from './helpers'
import { useRowModel } from './row-models-context'

/** What of a row's device the row value reads. */
export type RowValueDevice = Pick<
  DeviceItemDevice,
  'id' | 'name' | 'role' | 'display' | 'sourceInfo' | 'type'
>

export interface RowMeasurementProps {
  readonly measurement: HeroMeasurement
  readonly lang: HeroLang
  readonly subject: ReadingDisplaySubject | null
}

/** A measurement as the row reads it: the value in its tone, then the unit small and muted. */
export function RowMeasurement({ measurement, lang, subject }: RowMeasurementProps): ReactNode {
  const text = useMeasurementText(measurement, lang, subject)
  return (
    <span
      data-testid="row-measurement"
      className="inline-flex min-w-0 items-baseline gap-0.5 whitespace-nowrap text-xs font-medium tabular-nums"
    >
      <span className={cn('min-w-0 truncate', TONE_CLASS[measurement.tone])}>{text.value}</span>
      {text.unit === null ? null : (
        <span className="text-xs font-normal text-foreground-muted">{text.unit}</span>
      )}
    </span>
  )
}

export interface ModelRowReadingProps {
  readonly device: RowValueDevice
  /** Drawn when the row model carries no measurement for the device. */
  readonly fallback: ReactNode
}

/** A Sensor row's value, from the row model's measurement. */
export function ModelRowReading({ device, fallback }: ModelRowReadingProps): ReactNode {
  const { stage } = useRowModel(device.id)
  const lang = useHeroLang()
  if (stage.status === 'pending') return null
  const measurement = stage.status === 'ok' ? stage.row.measurement : undefined
  if (measurement === undefined) return <>{fallback}</>
  return <RowMeasurement measurement={measurement} lang={lang} subject={device} />
}

/** A value written but not yet read back: drawn in place of the model's until it lands. */
interface PendingValue {
  readonly controlId: string
  readonly value: number | string
}

/** What a row asks before it sends: which confirmation, and the action or value it names. */
interface RowQuestion {
  readonly confirm: HeroConfirm
  readonly label: string
  readonly value?: string
}

/** One write a row control asks for: the call, and the value to show meanwhile. */
interface RowWrite {
  readonly call: HeroCall
  readonly controlId: string
  readonly value: number | string
  /** The question asked before it is sent; absent = none. */
  readonly question?: RowQuestion
}

/** The kinds of control a row edits inline. */
type InlineControl = HeroControl

interface RowControlProps {
  readonly control: InlineControl
  readonly device: RowValueDevice
  readonly pending: PendingValue | null
  readonly write: (w: RowWrite) => void
  /** Runs an action that sets no value (a press, a switch); asks first when the action says so. */
  readonly run: (action: HeroAction) => void
  /** Whether a confirmation can be asked here (a dialog provider is mounted). */
  readonly canConfirm: boolean
  /** A question about a value is open: nothing else is sent. */
  readonly asking: boolean
}

const controlKeyOf = (control: HeroControl): string =>
  control.kind === 'action' ? control.action.id : control.id

function withValue(call: HeroCall, valueArg: string, value: number | string): HeroCall {
  return { ...call, args: heroArgsWithValue(call.args, valueArg, value) }
}

/** The row's inline control for one model control. */
function RowControl({
  control,
  device,
  pending,
  write,
  run,
  canConfirm,
  asking,
}: RowControlProps): ReactNode {
  const t = useUiText()
  const lang = useHeroLang()
  const unitPreferences = useUnitPreferences()
  const optimistic =
    pending !== null && pending.controlId === controlKeyOf(control) ? pending.value : undefined
  switch (control.kind) {
    case 'action': {
      const { action } = control
      return (
        <Button
          size="xs"
          variant={action.emphasis === 'primary' ? 'primary' : 'outline'}
          disabled={action.confirm !== null && !canConfirm}
          onClick={(e) => {
            e.stopPropagation()
            run(action)
          }}
        >
          {pickText(action.label, lang)}
        </Button>
      )
    }
    case 'toggle':
      return (
        <Switch
          aria-label={pickText(control.label, lang)}
          checked={control.on === true}
          disabled={control.on === null}
          onCheckedChange={(next) => run(next ? control.turnOn : control.turnOff)}
        />
      )
    case 'number':
    case 'slider': {
      const base = typeof optimistic === 'number' ? optimistic : control.value
      if (base === null) return <span className="text-xs text-foreground-subtle">—</span>
      const shown = numericControlDisplay({
        quantity: controlQuantityOf(device.sourceInfo?.quantity),
        display: device.display,
        unitPreferences,
      })
      const unit = shown.unit ?? (control.unit === '' ? undefined : control.unit)
      const step = control.step === null ? undefined : shown.stepToShown(control.step)
      const question = control.kind === 'slider' ? control.confirm : undefined
      return (
        <NumericControl
          value={shown.toShown(base)}
          busy={question !== undefined && (asking || !canConfirm)}
          commitWhenDone={question !== undefined}
          {...(step === undefined ? {} : { step })}
          {...(control.kind === 'slider'
            ? { min: shown.toShown(control.min), max: shown.toShown(control.max) }
            : {})}
          {...(unit === undefined ? {} : { unit })}
          {...(shown.precision === undefined ? {} : { precision: shown.precision })}
          onCommit={(v) => {
            const value = shown.toBase(v)
            write({
              call: withValue(control.call, control.valueArg, value),
              controlId: control.id,
              value,
              ...(question === undefined
                ? {}
                : {
                    question: {
                      confirm: question,
                      label: pickText(control.label, lang),
                      value: `${formatNumeric(v, shown.precision)}${unit ?? ''}`,
                    },
                  }),
            })
          }}
        />
      )
    }
    case 'picker':
      return (
        <Select
          aria-label={t('uiLibrary.controlPanel.value', 'Control value')}
          wrapperClassName="w-full min-w-0"
          value={typeof optimistic === 'string' ? optimistic : (control.current ?? '')}
          onChange={(e) => {
            e.stopPropagation()
            const value = e.target.value
            write({
              call: withValue(control.call, control.valueArg, value),
              controlId: control.id,
              value,
            })
          }}
          className="h-6 w-full max-w-full min-w-0 truncate text-xs"
        >
          {(typeof optimistic === 'string' ? optimistic : (control.current ?? '')) === '' && (
            <option value="" disabled>
              —
            </option>
          )}
          {control.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      )
    case 'text':
      return (
        <TextControl
          value={control.value ?? ''}
          busy={false}
          onCommit={(value) =>
            write({
              call: withValue(control.call, control.valueArg, value),
              controlId: control.id,
              value,
            })
          }
        />
      )
  }
}

/** The types whose row, with no control to offer, still reads out the model's status word. */
const READOUT_TYPES: ReadonlySet<string> = new Set([
  DeviceType.Control,
  DeviceType.Update,
  DeviceType.EventEmitter,
])

/** A date / time / datetime control reads out in the viewer's locale, as its row always did. */
function readoutText(device: RowValueDevice, text: string): string {
  const shape = device.sourceInfo?.dateTimeShape
  return device.type === DeviceType.Control && shape !== undefined && text !== ''
    ? formatControlDateTime(text, shape)
    : text
}

export interface ModelRowControlProps {
  readonly device: RowValueDevice
  /** Draw only these kinds of control (a child row offers a choice, nothing wider). */
  readonly kinds?: readonly HeroControl['kind'][]
}

/**
 * A model-drawn row's controls: the row model's primary control then its extras, or
 * the status word when the model offers none. A write shows its value at once and
 * keeps the control live (no lock while it travels), as the control panel does; a
 * refused write is reported and the read-back value returns.
 */
export function ModelRowControl({ device, kinds }: ModelRowControlProps): ReactNode {
  const t = useUiText()
  const lang = useHeroLang()
  const client = useTrpcClient()
  const alert = useAlertIfAvailable()
  const confirm = useConfirmIfAvailable()
  const { stage, refetch } = useRowModel(device.id)
  const [pending, setPending] = useState<PendingValue | null>(null)
  const send = useCallback(
    async (call: HeroCall): Promise<void> => {
      try {
        const bindings = await client.deviceManager.getBindings.query({ deviceId: device.id })
        const nodeId = bindings.entries.find((e) => e.capName === call.cap)?.providerNodeId
        await callHeroAction(client, call, device.id, nodeId)
        await refetch()
      } catch (err) {
        await alert?.({
          title: t('uiLibrary.controlPanel.setFailed', 'Could not set the value'),
          message: err instanceof Error ? err.message : String(err),
          variant: 'danger',
        })
      }
    },
    [alert, client, device.id, refetch, t],
  )
  /** The model's question; no dialog to ask it in counts as a no. */
  const ask = useCallback(
    async ({ confirm: kind, ...what }: RowQuestion): Promise<boolean> => {
      if (confirm === undefined) return false
      const copy = confirmCopy(kind, t, { device: device.name, ...what })
      return confirm({
        title: copy.title,
        message: copy.message,
        confirmLabel: copy.confirm,
        variant: kind === 'press' ? 'default' : 'danger',
      })
    },
    [confirm, device.name, t],
  )
  const [asking, setAsking] = useState(false)
  /** Counts the refusals: a control drawn anew shows the real value again. */
  const [refusals, setRefusals] = useState(0)
  const put = useCallback(
    (w: RowWrite): void => {
      setPending({ controlId: w.controlId, value: w.value })
      void send(w.call).finally(() =>
        setPending((p) => (p?.controlId === w.controlId && p.value === w.value ? null : p)),
      )
    },
    [send],
  )
  const write = useCallback(
    (w: RowWrite): void => {
      const { question } = w
      if (question === undefined) {
        put(w)
        return
      }
      setAsking(true)
      void ask(question)
        .then((ok) => (ok ? put(w) : setRefusals((n) => n + 1)))
        .finally(() => setAsking(false))
    },
    [ask, put],
  )
  const run = useCallback(
    (action: HeroAction): void => {
      void (async () => {
        const { confirm: kind } = action
        if (kind !== null && !(await ask({ confirm: kind, label: pickText(action.label, lang) }))) {
          return
        }
        await send(action.call)
      })()
    },
    [ask, lang, send],
  )
  if (stage.status !== 'ok') return null
  const { primary, extras, statusLine } = stage.row
  const all = [...(primary === null ? [] : [primary]), ...(extras ?? [])]
  const controls = kinds === undefined ? all : all.filter((c) => kinds.includes(c.kind))
  if (controls.length === 0) {
    if (kinds !== undefined) return null
    const head = statusLine[0]
    if (head === undefined || !READOUT_TYPES.has(device.type)) return null
    return (
      <span data-testid="row-readout" className="min-w-0 truncate text-xs text-foreground-muted">
        {readoutText(device, pickText(head, lang))}
      </span>
    )
  }
  const rows = controls.map((control) => (
    <RowControl
      key={`${controlKeyOf(control)}:${String(refusals)}`}
      control={control}
      device={device}
      pending={pending}
      write={write}
      run={run}
      canConfirm={confirm !== undefined}
      asking={asking}
    />
  ))
  // A child row (`kinds`) sizes the control itself: a compact slot only when there is one.
  if (kinds === undefined) {
    // The extras are the pieces a folded row hides; the primary control stays.
    return rows.map((row, i) =>
      i === 0 ? (
        row
      ) : (
        <span key={row.key} data-row-fold="" className="inline-flex min-w-0">
          {row}
        </span>
      ),
    )
  }
  return <span className="w-28 min-w-0 flex-shrink-0">{rows}</span>
}
