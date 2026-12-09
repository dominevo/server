import type { DeviceSearchRequires } from '@dominevo/types'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Button } from '../../primitives/button'
import { IconButton } from '../../primitives/icon-button'
import { Radio } from '../../primitives/radio'
import { ColumnsShell, type ColumnsShellColumn } from '../columns-shell'
import { DeviceListColumn } from '../device-value-field/device-value-field'
import { useRecentDevices } from '../device-value-picker/use-recent-devices'
import { ViewSwitch } from '../view-switch'
import {
  canLeaveColumn,
  type EventColumnId,
  type EventOrder,
  eventFieldColumnIds,
  initialEventStep,
} from './event-field-model'

/** One picked event, drawn in the always-visible line with its remove button. */
export interface EventFieldPick {
  readonly key: string
  readonly label: ReactNode
  /** The pick is no longer declared by its device. */
  readonly warning?: boolean
  /** Under the label (a mode line). */
  readonly extra?: ReactNode
  readonly onRemove?: () => void
}

export interface EventFieldProps {
  /** Only devices providing these caps are listed; a device that cannot fire the event is never offered. */
  readonly requires?: DeviceSearchRequires | undefined
  readonly contextDeviceId?: number
  readonly excludeIds?: readonly number[]
  readonly excludeTypes?: readonly string[]
  readonly fixedTypes?: readonly string[]
  readonly suggestions?: ReactNode
  readonly deviceId: number | null
  /** `null` = the picked device was removed from the selection. */
  readonly onDeviceChange: (id: number | null) => void
  readonly deviceLabel: ReactNode
  /** The event column: what the picked device fires (or the fleet's events when `eventsAlways`). */
  readonly events: ReactNode
  /** `true`: `events` is the column even when no device is picked. */
  readonly eventsAlways?: boolean
  /** An event is picked: the steps layout may move on. */
  readonly eventChosen: boolean
  /** The third column; absent = two columns. */
  readonly options?: ReactNode
  /** Several picks (a trigger of several events): each a line with its remove. Absent = the device line. */
  readonly picks?: readonly EventFieldPick[]
  /** Said in the selection line while no device is picked (an event of any device). */
  readonly anyDeviceText?: string
  readonly order?: EventOrder
  /** Given: the device ⇄ event toggle is drawn. */
  readonly onOrderChange?: (order: EventOrder) => void
  readonly heading?: string
  readonly eventHeading?: string
  readonly optionsHeading?: string
  readonly deviceListTestId?: string
  /** Remember what this field picked last (per browser); defaults to the list's test id. */
  readonly recentKey?: string
  readonly testId?: string
  readonly fillHeight?: boolean
}

function PickLine({ pick }: { readonly pick: EventFieldPick }): ReactNode {
  const t = useUiText()
  return (
    <li data-testid="event-field-pick" className="flex items-start gap-2 px-3 py-1.5 text-xs">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={pick.warning === true ? 'text-warning' : 'font-medium text-foreground'}>
          {pick.label}
        </span>
        {pick.extra}
      </div>
      {pick.onRemove !== undefined && (
        <IconButton
          variant="ghost"
          icon={X}
          aria-label={t('uiLibrary.eventField.removePick', 'Remove this event')}
          onClick={pick.onRemove}
        />
      )}
    </li>
  )
}

/**
 * An EVENT editor: numbered columns, device | event | options (or event | device | options with
 * the toggle). Each column scrolls inside its own box, never the page; what is picked stays on top
 * with a remove button; a narrow container or a phone gets steps with Back / Next. A device that
 * cannot fire the event, or an event the device does not declare, is never offered. Adapters
 * decide what the events are and what a pick stores (D1138).
 */
export function EventField(props: EventFieldProps): ReactNode {
  const t = useUiText()
  const testId = props.testId ?? 'event-field'
  const order = props.order ?? 'device-first'
  const recents = useRecentDevices(props.recentKey ?? props.deviceListTestId ?? testId)
  const hasOptions = props.options !== undefined
  const pickDevice = (id: number): void => {
    recents.push(id)
    if (id !== props.deviceId) props.onDeviceChange(id)
  }
  const eventsReachable = props.eventsAlways === true || props.deviceId !== null
  const eventContent = (
    <div data-testid={`${testId}-events`} className="flex flex-col gap-2 py-1">
      {eventsReachable || order === 'event-first' ? (
        props.events
      ) : (
        <p className="text-caption text-foreground-subtle">
          {t('uiLibrary.eventField.pickDevice', 'Pick a device to see what it fires.')}
        </p>
      )}
    </div>
  )
  const byId: Record<EventColumnId, ColumnsShellColumn> = {
    device: {
      id: 'device',
      title: props.heading ?? t('uiLibrary.eventField.deviceColumn', 'Device'),
      scroll: 'self',
      content: (
        <DeviceListColumn
          testId={testId}
          requires={props.requires}
          contextDeviceId={props.contextDeviceId}
          fixedTypes={props.fixedTypes}
          excludeIds={props.excludeIds}
          excludeTypes={props.excludeTypes}
          suggestions={props.suggestions}
          deviceId={props.deviceId}
          deviceListTestId={props.deviceListTestId}
          onPick={pickDevice}
          recentIds={recents.ids}
        />
      ),
    },
    event: {
      id: 'event',
      title: props.eventHeading ?? t('uiLibrary.eventField.eventColumn', 'Event'),
      content: eventContent,
    },
    options: {
      id: 'options',
      title: props.optionsHeading ?? t('uiLibrary.eventField.optionsColumn', 'Options'),
      content: (
        <div data-testid={`${testId}-options`} className="flex flex-col gap-3 py-1">
          {props.options}
        </div>
      ),
    },
  }
  const ids = eventFieldColumnIds(order, hasOptions)
  const columns = ids.map((id) => byId[id])
  const ctx = {
    deviceId: props.deviceId,
    eventChosen: props.eventChosen,
    eventsAlways: props.eventsAlways === true,
  }
  const toggle =
    props.onOrderChange === undefined ? null : (
      <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-1.5">
        <ViewSwitch
          ariaLabel={t('uiLibrary.eventField.orderLabel', 'Pick by')}
          testId={`${testId}-order`}
          value={order}
          onChange={props.onOrderChange}
          options={[
            { id: 'device-first', label: t('uiLibrary.eventField.byDevice', 'By device') },
            { id: 'event-first', label: t('uiLibrary.eventField.byEvent', 'By event') },
          ]}
        />
      </div>
    )
  const selected =
    props.picks !== undefined ? (
      props.picks.length > 0 ? (
        <ul
          data-testid={`${testId}-selected`}
          className="max-h-32 divide-y divide-border-subtle overflow-y-auto border-b border-border-subtle"
        >
          {props.picks.map((pick) => (
            <PickLine key={pick.key} pick={pick} />
          ))}
        </ul>
      ) : null
    ) : (
      <div
        data-testid={`${testId}-selected`}
        className="flex items-center gap-2 border-b border-border-subtle px-3 py-1.5"
      >
        <p className="min-w-0 flex-1 text-xs text-foreground">
          {props.deviceId === null ? (
            <span className="text-foreground-subtle">{props.anyDeviceText}</span>
          ) : (
            <span className="font-medium">{props.deviceLabel}</span>
          )}
        </p>
        {props.deviceId !== null && (
          <IconButton
            variant="ghost"
            icon={X}
            aria-label={t('uiLibrary.eventField.remove', 'Remove the device')}
            data-testid={`${testId}-remove`}
            onClick={() => props.onDeviceChange(null)}
          />
        )}
      </div>
    )
  const summary =
    toggle === null && selected === null ? undefined : (
      <>
        {toggle}
        {selected}
      </>
    )
  return (
    <div
      data-testid={testId}
      className={props.fillHeight === true ? 'flex min-h-0 flex-1 flex-col' : undefined}
    >
      <ColumnsShell
        key={order}
        columns={columns}
        summary={summary}
        initialStep={initialEventStep(props.eventChosen, columns.length)}
        fill={props.fillHeight === true}
        canAdvance={(index) => {
          const id = ids[index]
          return id === undefined || canLeaveColumn(id, order, ctx)
        }}
      />
    </div>
  )
}

export interface EventOptionRow {
  readonly value: string
  readonly label: string
  /** Why it is shown despite not being declared (the stored one). */
  readonly flag?: string
}

export interface EventOptionListProps {
  readonly options: readonly EventOptionRow[]
  readonly value: string
  readonly onChange: (value: string) => void
  /** Draw a "clear" control that writes back the empty value (a radio cannot be unselected). */
  readonly clearable?: boolean
  /** One list per screen. */
  readonly name?: string
  readonly testId?: string
}

/** The events of one device as radio rows; only what the device declares is ever listed. */
export function EventOptionList({
  options,
  value,
  onChange,
  clearable = false,
  name = 'event-option',
  testId,
}: EventOptionListProps): ReactNode {
  const t = useUiText()
  return (
    <ul data-testid={testId} role="radiogroup" className="flex flex-col gap-1">
      {options.map((option) => (
        <li key={option.value}>
          <label className="flex items-center gap-2 text-caption text-foreground">
            <Radio
              name={name}
              checked={option.value === value}
              data-testid={testId === undefined ? undefined : `${testId}-${option.value}`}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
            {option.flag !== undefined && <span className="text-warning">{option.flag}</span>}
          </label>
        </li>
      ))}
      {clearable && value !== '' && (
        <li>
          <Button
            variant="ghost"
            size="sm"
            data-testid={testId === undefined ? undefined : `${testId}-clear`}
            onClick={() => onChange('')}
          >
            {t('uiLibrary.eventField.clearEvent', 'Clear the event')}
          </Button>
        </li>
      )}
    </ul>
  )
}
