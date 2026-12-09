import { ChevronDown } from 'lucide-react'
import { type JSX, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { useDeviceStateGetCapSlice } from '../../generated/system-hooks'
import { Checkbox } from '../../primitives/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover'
import { INPUT_SHELL, SelectedChip } from '../device-picker/SelectedChip'
import { useDeviceLabelById } from '../device-name/use-device-label'
import {
  DEVICE_EVENT_CAP,
  type DeviceEventVocabulary,
  type DeviceFiredEntry,
  describeDeviceEvent,
  deviceEventVocabularyOf,
  groupDeviceEvents,
  isDeviceEventGone,
  type PickedDeviceEvent,
  pickOfEntry,
  pickOfFiredEntry,
  sameDeviceEvent,
  toggleFiredEntry,
} from '../device-value-picker/device-event-model'
import { EventField, type EventFieldPick } from './event-field'

const REQUIRES = { caps: [DEVICE_EVENT_CAP] } as const

export interface DeviceFiredFieldProps {
  /** Whole `device-fired` leaves, as the automation stores them; ids are generated on add and kept. */
  readonly value: readonly DeviceFiredEntry[]
  readonly onChange: (next: readonly DeviceFiredEntry[]) => void
  readonly maxItems?: number
  readonly disabled?: boolean
  readonly placeholder?: string
  /** Remember what this field picked last (per browser). */
  readonly recentKey?: string
  readonly id?: string
  readonly testId?: string
  readonly className?: string
}

function useDeviceEventVocabulary(deviceId: number): DeviceEventVocabulary {
  const query = useDeviceStateGetCapSlice(
    { deviceId, capName: DEVICE_EVENT_CAP },
    { enabled: deviceId > 0 },
  )
  return deviceEventVocabularyOf({ status: query.status, data: query.data })
}

/** One picked event: "device · part · event", the device named by the shared resolver. */
function useEntryLabel(entry: DeviceFiredEntry): { readonly text: string; readonly gone: boolean } {
  const device = useDeviceLabelById(entry.deviceId, 'compact')
  const vocabulary = useDeviceEventVocabulary(entry.deviceId)
  const pick = pickOfFiredEntry(entry)
  return {
    text: pick === undefined ? device : `${device} · ${describeDeviceEvent(pick, vocabulary)}`,
    gone: pick !== undefined && isDeviceEventGone(pick, vocabulary),
  }
}

function EventChip({
  entry,
  onRemove,
}: {
  readonly entry: DeviceFiredEntry
  readonly onRemove?: () => void
}): JSX.Element {
  const label = useEntryLabel(entry)
  return (
    <SelectedChip
      label={label.text}
      warning={label.gone}
      {...(onRemove === undefined ? {} : { onRemove })}
    />
  )
}

function PickedLabel({ entry }: { readonly entry: DeviceFiredEntry }): JSX.Element {
  const label = useEntryLabel(entry)
  return <>{label.text}</>
}

interface DeviceEventsProps {
  readonly deviceId: number
  readonly value: readonly DeviceFiredEntry[]
  readonly onToggle: (pick: PickedDeviceEvent) => void
}

/** The event column: what the chosen device fires, by part, each event a checkbox. */
function DeviceEvents({ deviceId, value, onToggle }: DeviceEventsProps): JSX.Element {
  const t = useUiText()
  const device = useDeviceLabelById(deviceId, 'compact')
  const vocabulary = useDeviceEventVocabulary(deviceId)
  return (
    <div data-testid="dep-events" className="flex flex-col">
      {vocabulary.kind === 'pending' && (
        <p className="px-1 py-2 text-xs text-foreground-subtle">
          {t('uiLibrary.deviceEventPicker.loading', 'Reading what this device can fire…')}
        </p>
      )}
      {vocabulary.kind === 'unknown' && (
        <p className="px-1 py-2 text-xs text-warning">
          {t('uiLibrary.deviceEventPicker.unknown', 'What this device can fire could not be read.')}
        </p>
      )}
      {vocabulary.kind === 'known' && vocabulary.entries.length === 0 && (
        <p className="px-1 py-2 text-xs text-foreground-subtle">
          {t('uiLibrary.deviceEventPicker.none', 'This device declares no event.')}
        </p>
      )}
      {vocabulary.kind === 'known' &&
        groupDeviceEvents(vocabulary.entries).map((group) => (
          <div key={group.label ?? ''} role="group" aria-label={group.label ?? device}>
            {group.label !== null && (
              <div className="px-1 pt-2 pb-0.5 text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                {group.label}
              </div>
            )}
            {group.entries.map((entry) => {
              const pick = pickOfEntry(deviceId, entry)
              return (
                <label
                  key={`${entry.source?.id ?? ''}|${entry.id}`}
                  className="flex w-full cursor-pointer items-center gap-2 px-1 py-2 text-xs text-foreground hover:bg-surface-hover"
                >
                  <Checkbox
                    checked={value.some((v) => {
                      const own = pickOfFiredEntry(v)
                      return own !== undefined && sameDeviceEvent(own, pick)
                    })}
                    onChange={() => onToggle(pick)}
                  />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                </label>
              )
            })}
          </div>
        ))}
    </div>
  )
}

/**
 * The event field for "which events of which devices": a closed field whose chips are the
 * picks (each removable), opening the shared {@link EventField} — device | event — where
 * several events of several devices are ticked. A pick is a whole `device-fired` leaf.
 */
export function DeviceFiredField(props: DeviceFiredFieldProps): JSX.Element {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const full = props.maxItems !== undefined && props.value.length >= props.maxItems
  const remove = (entry: DeviceFiredEntry): void =>
    props.onChange(props.value.filter((v) => v !== entry))
  const picks: readonly EventFieldPick[] = props.value.map((entry, index) => ({
    key: entry.id ?? `${String(entry.deviceId)}-${String(index)}`,
    label: <PickedLabel entry={entry} />,
    onRemove: () => remove(entry),
  }))
  return (
    <div
      id={props.id}
      data-testid={props.testId}
      className={cn('flex flex-col gap-1.5', props.className)}
    >
      {props.value.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {props.value.map((entry, index) => (
            <EventChip
              key={entry.id ?? `${String(entry.deviceId)}-${String(index)}`}
              entry={entry}
              {...(props.disabled === true ? {} : { onRemove: () => remove(entry) })}
            />
          ))}
        </div>
      )}
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) setDeviceId(null)
          setOpen(next)
        }}
        className="block w-full"
      >
        <PopoverTrigger
          disabled={props.disabled === true || full}
          className={cn(
            INPUT_SHELL,
            'h-7 w-full justify-between py-0 text-left text-xs text-foreground-subtle disabled:opacity-50',
          )}
        >
          <span className="truncate">
            {props.placeholder ?? t('uiLibrary.deviceEventPicker.add', 'Add event…')}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent className="h-[min(70vh,30rem)] w-[min(44rem,calc(100vw-1rem))] overflow-hidden p-0">
          <EventField
            testId="device-fired-field"
            deviceListTestId={props.testId === undefined ? undefined : `${props.testId}-devices`}
            requires={REQUIRES}
            {...(props.recentKey === undefined ? {} : { recentKey: props.recentKey })}
            deviceId={deviceId}
            onDeviceChange={setDeviceId}
            deviceLabel={null}
            picks={picks}
            eventChosen={deviceId !== null}
            fillHeight
            events={
              deviceId === null ? null : (
                <DeviceEvents
                  deviceId={deviceId}
                  value={props.value}
                  onToggle={(pick) =>
                    props.onChange(toggleFiredEntry(props.value, pick, props.maxItems))
                  }
                />
              )
            }
          />
        </PopoverContent>
      </Popover>
    </div>
  )
}
