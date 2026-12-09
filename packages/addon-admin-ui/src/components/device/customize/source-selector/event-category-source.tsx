/**
 * A device and one event its caps declare — the automation "device event"
 * trigger, in the shared event field: device | event, or event | device with the toggle.
 * Customize's edge, debounce, timeout, cooldown and source mode are a different host
 * (`shape: 'pulse' | 'span'`) on the same field.
 */
import { EventField, EventOptionList, type EventOrder } from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceBoundCaps } from '../../../device-do-action/use-device-bound-caps'
import {
  capsDeclaringEvent,
  declaredEventOptions,
  type EventOption,
  eventSelectOptions,
  fleetEventOptions,
} from './event-category-options'

export interface EventCategoryDevice {
  readonly id: number
  readonly name: string
  readonly type?: string
}

export interface SourceSelectorEventCategoryProps {
  readonly kind: 'event'
  readonly shape: 'category'
  readonly devicePickerTestId: string
  readonly deviceId: number | null
  readonly onDeviceChange: (deviceId: number | null) => void
  readonly category: string
  readonly onCategoryChange: (category: string) => void
  readonly knownDevices: readonly EventCategoryDevice[]
  readonly excludeTypes?: readonly string[]
}

type DeclaredEvents =
  | { readonly state: 'ready'; readonly options: readonly EventOption[] }
  | { readonly state: 'pending' }
  | { readonly state: 'failed' }

/** The events the vocabulary declares for the picked device, or for any device when none is. */
function useDeclaredEvents(
  deviceId: number | null,
  deviceType: string | undefined,
  language: string,
): DeclaredEvents {
  const caps = useDeviceBoundCaps(deviceId ?? 0)
  const locale = language.toLowerCase().startsWith('it') ? 'it' : 'en'
  if (deviceId === null) return { state: 'ready', options: fleetEventOptions(locale) }
  if (caps.status === 'error') return { state: 'failed' }
  if (caps.status !== 'success') return { state: 'pending' }
  return { state: 'ready', options: declaredEventOptions(caps.data, deviceType, locale) }
}

interface EventCategoryColumnProps {
  readonly deviceId: number | null
  readonly deviceType: string | undefined
  readonly category: string
  readonly onCategoryChange: (category: string) => void
}

/** What the picked device declares (the fleet's events with none), as radio rows. */
function EventCategoryColumn({
  deviceId,
  deviceType,
  category,
  onCategoryChange,
}: EventCategoryColumnProps): ReactNode {
  const { t, i18n } = useTranslation()
  const declared = useDeclaredEvents(deviceId, deviceType, i18n.language)
  if (declared.state === 'pending') {
    return (
      <p
        role="status"
        className="text-xs text-foreground-subtle"
        data-testid="trigger-event-loading"
      >
        {t('automation.triggerEditor.eventsLoading')}
      </p>
    )
  }
  if (declared.state === 'failed') {
    return (
      <p role="alert" className="text-xs text-danger" data-testid="trigger-event-failed">
        {t('automation.triggerEditor.eventsFailed')}
      </p>
    )
  }
  const notDeclared = t('automation.triggerEditor.eventNotDeclared')
  const options = eventSelectOptions(declared.options, category, notDeclared)
  if (options.length === 0) {
    return (
      <p className="text-xs text-foreground-subtle" data-testid="trigger-event-none">
        {t('automation.triggerEditor.eventsNone')}
      </p>
    )
  }
  return (
    <EventOptionList
      testId="trigger-event-options"
      name="trigger-event"
      value={category}
      onChange={onCategoryChange}
      clearable={category !== ''}
      options={options.map((option) =>
        declared.options.some((own) => own.value === option.value)
          ? { value: option.value, label: option.label }
          : { value: option.value, label: option.value, flag: `(${notDeclared})` },
      )}
    />
  )
}

export function EventCategorySource(props: SourceSelectorEventCategoryProps): ReactNode {
  const { t } = useTranslation()
  const [order, setOrder] = useState<EventOrder>('device-first')
  const known = props.knownDevices.find((row) => row.id === props.deviceId)
  const requiredCaps = props.category === '' ? [] : capsDeclaringEvent(props.category)
  const eventFirst = order === 'event-first'
  return (
    <EventField
      testId="source-selector"
      deviceListTestId={props.devicePickerTestId}
      heading={t('automation.triggerEditor.fromDevice', 'From device')}
      eventHeading={t('automation.triggerEditor.eventCategory', 'Event category')}
      {...(props.excludeTypes === undefined ? {} : { excludeTypes: props.excludeTypes })}
      {...(eventFirst && requiredCaps.length > 0 ? { requires: { caps: requiredCaps } } : {})}
      deviceId={props.deviceId}
      onDeviceChange={props.onDeviceChange}
      deviceLabel={known?.name ?? null}
      anyDeviceText={t('automation.triggerEditor.anyDevice', 'Any device')}
      order={order}
      onOrderChange={setOrder}
      eventsAlways
      eventChosen={props.category !== ''}
      events={
        <EventCategoryColumn
          deviceId={props.deviceId}
          deviceType={known?.type}
          category={props.category}
          onCategoryChange={props.onCategoryChange}
        />
      }
    />
  )
}
