/**
 * <DeviceScopeSelector> — the operator-facing editor for a v3
 * {@link DeviceSelector}: the "on WHICH devices" half of a scope grant, built on
 * the {@link ScopeSelector} (D1138).
 *
 * One choice per selector kind, because the kinds are not interchangeable and
 * the operator has to choose between them deliberately:
 *
 *   All      → every device, now and forever. DYNAMIC.
 *   By type  → every device of a `DeviceType`. DYNAMIC.
 *   By room  → every device carrying an operator-assigned `location` label.
 *              DYNAMIC. Offered ONLY when the fleet actually has labels.
 *   Chosen   → an explicit id list. STATIC — a device added later is NOT covered.
 *
 * Each list is the shell's: search, one Filters button, the list scrolling inside
 * its box, the picked items in view with a remove. Counts are live ("Camera ·
 * 12"). A selection the fleet no longer carries stays a removable row, never
 * silently dropped.
 */
import { DeviceType, type DeviceSelector } from '@dominevo/types'
import { Link2 } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { defaultUiText, UiTrans, useUiText, type UiTextFn } from '../../contexts/ui-text'
import { useDeviceManagerListAll, useDeviceManagerListAreas } from '../../generated/system-hooks'
import { Checkbox } from '../../primitives/checkbox'
import type { AddManyItem } from '../add-many-dialog/add-many-model'
import { deviceTypeLabel } from '../device-meta'
import { deviceListStateOf } from '../device-picker/device-selection'
import type { PickerItem } from '../device-picker/device-picker-model'
import { ScopeSelector, type ScopeOption } from './ScopeSelector'
import { useDeviceScopeItems } from './use-scope-items'

/** The device fields this selector reads. */
export interface SelectorDevice {
  readonly id: number
  readonly name: string
  readonly type: DeviceType
  readonly location: string | null
  readonly parentDeviceId: number | null
}

export type DeviceSelectorTab = 'all' | 'types' | 'locations' | 'areas' | 'ids'

export interface DeviceScopeSelectorProps {
  readonly value: DeviceSelector
  readonly onChange: (next: DeviceSelector) => void
  /**
   * `includeLinked` lives next to the selector because it changes what the
   * selector REACHES, not what it selects. Omit both to hide the toggle (the raw
   * picker renders it per row instead).
   */
  readonly includeLinked?: boolean
  readonly onIncludeLinkedChange?: (next: boolean) => void
  /**
   * Ids the CALLER may delegate. `null` = unclamped (admin). A clamped selector
   * lists only the devices inside the set and counts only those.
   */
  readonly clampToDeviceIds?: readonly number[] | null
}

/**
 * A fresh selector when the operator switches choice. Switching is destructive
 * by nature — an `ids` list has no meaning as a `types` list — so each choice
 * starts empty rather than guessing a translation.
 */
function emptySelectorFor(tab: DeviceSelectorTab): DeviceSelector {
  switch (tab) {
    case 'all':
      return { kind: 'all' }
    case 'types':
      return { kind: 'types', types: [] }
    case 'locations':
      return { kind: 'locations', locations: [] }
    case 'areas':
      // An area rule cannot be empty, and this choice is never offered to switch TO (it only
      // shows an existing rule): the nearest valid selector is the one that selects nothing new.
      return { kind: 'all' }
    case 'ids':
      return { kind: 'ids', ids: [] }
  }
}

/** Turn a raw string back into the `DeviceType` union without a cast. */
function typeFromString(raw: string): DeviceType[] {
  return Object.values(DeviceType).filter((t) => String(t) === raw)
}

function countBy(devices: readonly SelectorDevice[], key: (d: SelectorDevice) => string | null) {
  const counts = new Map<string, number>()
  for (const d of devices) {
    const k = key(d)
    if (k === null || k.length === 0) continue
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return counts
}

/** Counted options as list items; a stored value the fleet lost stays listed at 0. */
function countedItems(
  counts: ReadonlyMap<string, number>,
  stored: readonly string[],
  label: (value: string) => string,
  detail: (count: number) => string,
): readonly AddManyItem<string>[] {
  const all = new Map(counts)
  for (const value of stored) if (!all.has(value)) all.set(value, 0)
  return [...all.entries()]
    .map(([value, count]) => ({ id: value, name: label(value), detail: detail(count) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function DeviceScopeSelector({
  value,
  onChange,
  includeLinked,
  onIncludeLinkedChange,
  clampToDeviceIds,
}: DeviceScopeSelectorProps): ReactNode {
  const t = useUiText()
  const query = useDeviceManagerListAll({})
  const { data: rawDevices } = query
  const { data: rawAreas } = useDeviceManagerListAreas()
  const listState = deviceListStateOf(query)
  const areaNames = useMemo(
    () => new Map((rawAreas ?? []).map((a) => [a.id, a.name] as const)),
    [rawAreas],
  )

  const devices = useMemo<readonly SelectorDevice[]>(() => {
    const all = (rawDevices ?? []).map(
      (d): SelectorDevice => ({
        id: d.id,
        name: d.name,
        type: d.type,
        location: d.location,
        parentDeviceId: d.parentDeviceId,
      }),
    )
    if (clampToDeviceIds == null) return all
    const allowed = new Set(clampToDeviceIds)
    return all.filter((d) => allowed.has(d.id))
  }, [rawDevices, clampToDeviceIds])

  const deviceItems = useMemo<readonly PickerItem<number>[]>(
    () =>
      devices.map((d) => ({
        id: d.id,
        name: d.name,
        type: d.type,
        location: d.location,
        parentDeviceId: d.parentDeviceId,
      })),
    [devices],
  )
  const idItems = useDeviceScopeItems(deviceItems)

  const storedTypes = value.kind === 'types' ? value.types.map((type) => String(type)) : []
  const storedLocations = value.kind === 'locations' ? [...value.locations] : []
  const devicesDetail = (count: number): string =>
    t(
      'uiLibrary.deviceSelectorPicker.deviceCount',
      { one: '{{count}} device', other: '{{count}} devices' },
      { count },
    )
  const typeCounts = useMemo(() => countBy(devices, (d) => d.type), [devices])
  const locationCounts = useMemo(() => countBy(devices, (d) => d.location), [devices])
  const typeItems = countedItems(typeCounts, storedTypes, deviceTypeLabel, devicesDetail)
  const locationItems = countedItems(locationCounts, storedLocations, (l) => l, devicesDetail)

  const active: DeviceSelectorTab = value.kind
  // The room choice exists only when the fleet has rooms (or the rule is one).
  const hasLocations = locationCounts.size > 0 || active === 'locations'
  const options: readonly ScopeOption<DeviceSelectorTab>[] = [
    { id: 'all', label: t('uiLibrary.deviceSelectorPicker.tabAll', 'All') },
    { id: 'types', label: t('uiLibrary.deviceSelectorPicker.tabTypes', 'By type') },
    ...(hasLocations
      ? [
          {
            id: 'locations' as const,
            label: t('uiLibrary.deviceSelectorPicker.tabRooms', 'By room'),
          },
        ]
      : []),
    ...(active === 'areas'
      ? [{ id: 'areas' as const, label: t('uiLibrary.deviceSelectorPicker.tabAreas', 'By area') }]
      : []),
    { id: 'ids', label: t('uiLibrary.deviceSelectorPicker.tabChosen', 'Chosen') },
  ]

  const choose = (id: DeviceSelectorTab): void => onChange(emptySelectorFor(id))

  const notices =
    includeLinked !== undefined && onIncludeLinkedChange !== undefined ? (
      <IncludeLinkedToggle value={includeLinked} onChange={onIncludeLinkedChange} />
    ) : undefined

  const base = {
    options,
    active,
    onActiveChange: choose,
    ariaLabel: t('uiLibrary.deviceSelectorPicker.ariaLabel', 'Which devices'),
    notices,
    testId: 'device-scope-selector',
  }

  if (value.kind === 'types') {
    return (
      <ScopeSelector<string, DeviceSelectorTab>
        {...base}
        list={{
          items: typeItems,
          listState,
          noun: 'device',
          value: storedTypes,
          onChange: (next) =>
            onChange({ kind: 'types', types: next.flatMap((type) => typeFromString(type)) }),
          emptyMessage: t(
            'uiLibrary.deviceSelectorPicker.noTypes',
            'No devices to pick a type from.',
          ),
          emptyLabel: t('uiLibrary.deviceSelectorPicker.noType', 'No type chosen'),
          note: t(
            'uiLibrary.deviceSelectorPicker.typesFootnote',
            'Devices of a checked type are covered automatically as they are added.',
          ),
        }}
      />
    )
  }
  if (value.kind === 'locations') {
    return (
      <ScopeSelector<string, DeviceSelectorTab>
        {...base}
        list={{
          items: locationItems,
          listState,
          noun: 'device',
          value: storedLocations,
          onChange: (next) => onChange({ kind: 'locations', locations: next }),
          emptyMessage: t(
            'uiLibrary.deviceSelectorPicker.noRooms',
            'No device has a room assigned yet.',
          ),
          emptyLabel: t('uiLibrary.deviceSelectorPicker.noRoom', 'No room chosen'),
          note: t(
            'uiLibrary.deviceSelectorPicker.roomsFootnote',
            'A device with no room set is never covered by a room rule.',
          ),
        }}
      />
    )
  }
  if (value.kind === 'ids') {
    return (
      <ScopeSelector<number, DeviceSelectorTab>
        {...base}
        list={{
          items: idItems,
          listState,
          // Judged against the WHOLE fleet: a clamp hides devices from the list, it does not delete them (D315).
          fleet: {
            state: listState,
            devices:
              listState === 'answered'
                ? (rawDevices ?? []).map((d) => ({ id: d.id, name: d.name }))
                : undefined,
          },
          noun: 'device',
          value: value.ids,
          onChange: (next) => onChange({ kind: 'ids', ids: next }),
          emptyLabel: t('uiLibrary.deviceSelectorPicker.noDevice', 'No device chosen'),
          searchPlaceholder: t('uiLibrary.deviceSelectorPicker.search', 'Search devices…'),
          note: t(
            'uiLibrary.deviceSelectorPicker.fixedListPlain',
            'A fixed list — a device added later is not covered until you edit this.',
          ),
        }}
      />
    )
  }
  return (
    <ScopeSelector<number, DeviceSelectorTab>
      {...base}
      allNote={
        value.kind === 'all' ? (
          <>
            {t(
              'uiLibrary.deviceSelectorPicker.everyDevice',
              'Every device in this deployment — {{count}} right now.',
              { count: devices.length },
            )}{' '}
            {t(
              'uiLibrary.deviceSelectorPicker.laterCovered',
              'Devices added later are covered automatically.',
            )}
          </>
        ) : undefined
      }
      custom={
        value.kind === 'areas' ? (
          <div className="space-y-1 rounded border border-border bg-surface p-2">
            <p className="text-caption text-foreground">
              {value.areas.map((id) => areaNames.get(id) ?? id).join(', ')}
            </p>
            <p className="text-caption italic text-foreground-subtle">
              {t(
                'uiLibrary.deviceSelectorPicker.areasFootnote',
                'An area rule covers its sub-areas too. It is shown as saved; areas are picked elsewhere.',
              )}
            </p>
          </div>
        ) : undefined
      }
    />
  )
}

/**
 * The toggle whose OFF state is a real semantic restriction, so the hint says
 * what it costs rather than describing the mechanism: without it, an operator
 * granted a camera cannot fire the siren or floodlight attached to it, because
 * `create` does not inherit parent → child by default.
 */
function IncludeLinkedToggle({
  value,
  onChange,
}: {
  readonly value: boolean
  readonly onChange: (next: boolean) => void
}): ReactNode {
  const t = useUiText()
  return (
    <div className="rounded border border-border bg-surface p-2">
      <label className="flex cursor-pointer items-start gap-2">
        <Checkbox
          checked={value}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 rounded border-border focus:ring-primary"
        />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-caption font-medium text-foreground">
            <Link2 className="h-3 w-3" />
            {t('uiLibrary.deviceSelectorPicker.includeLinked', 'Include linked devices')}
          </span>
          <span className="mt-0.5 block text-caption text-foreground-subtle">
            {value ? (
              t(
                'uiLibrary.deviceSelectorPicker.linkedOn',
                'Accessories attached to a granted camera — siren, floodlight, PIR — are covered too.',
              )
            ) : (
              <UiTrans
                uiKey="uiLibrary.deviceSelectorPicker.linkedOff"
                fallback="Only the devices selected above. An operator granted a camera will <0>not</0> be able to trigger the siren or light attached to it."
                components={[<span key="n" className="font-medium text-foreground" />]}
              />
            )}
          </span>
        </span>
      </label>
    </div>
  )
}

/** Summary line for a selector — used by the raw picker's collapsed row. */
export function describeDeviceSelector(
  selector: DeviceSelector,
  t: UiTextFn = defaultUiText,
  areaNames: ReadonlyMap<string, string> = new Map(),
): string {
  switch (selector.kind) {
    case 'all':
      return t('uiLibrary.deviceSelectorPicker.allDevices', 'All devices')
    case 'ids':
      return selector.ids.length === 0
        ? t('uiLibrary.deviceSelectorPicker.noDevice', 'No device chosen')
        : t(
            'uiLibrary.deviceSelectorPicker.deviceCount',
            { one: '{{count}} device', other: '{{count}} devices' },
            { count: selector.ids.length },
          )
    case 'types':
      return selector.types.length === 0
        ? t('uiLibrary.deviceSelectorPicker.noType', 'No type chosen')
        : selector.types.map((type) => deviceTypeLabel(String(type))).join(', ')
    case 'locations':
      return selector.locations.length === 0
        ? t('uiLibrary.deviceSelectorPicker.noRoom', 'No room chosen')
        : selector.locations.join(', ')
    case 'areas':
      return selector.areas.map((id) => areaNames.get(id) ?? id).join(', ')
  }
}

/** Which tab a selector belongs to. */
export function tabForSelector(selector: DeviceSelector): DeviceSelectorTab {
  return selector.kind
}
