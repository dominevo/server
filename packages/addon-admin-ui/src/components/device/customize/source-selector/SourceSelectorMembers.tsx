/**
 * Multi-select half of `SourceSelector` for a group helper (D944 §5).
 * Devices are the template's type and catalog caps. Values are direct
 * matches only — a group does not offer incompatible fields, and an incompatible device is not listed at all.
 * The picked members sit in the shell's tray, each with the select of the reading it uses.
 */
import type { HelperMember, SourcePickRequest } from '@dominevo/types'
import {
  type AddManyItem,
  buildListing,
  type DeviceListState,
  ErrorBox,
  Input,
  resolveDeviceLabel,
  Select,
  SelectionShell,
  SelectionShellGroup,
  SelectionShellRow,
  useDeviceManagerGetWireableFields,
  useDeviceManagerListAll,
  useDeviceNameIndex,
  useDeviceNameNouns,
  useDeviceStateGetSnapshot,
} from '@dominevo/ui-library'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCapIndex } from '../assignments/use-cap-index'
import type { Known } from '../known'
import {
  formatLiveValue,
  liveWireableCatalog,
  readPath,
  toPickerDevices,
  type WireableCatalog,
} from '../source-picker-model'
import { vocabularyFieldLabel } from '../vocabulary-field-label'
import {
  acceptCaps,
  applyMemberSelection,
  compatibleMemberDevices,
  directAcceptFields,
  type MemberDevice,
  type MemberField,
  selectedIdsForMembers,
  unhistorisedFields,
} from './source-selector-members-model'

export interface MemberRefuse {
  readonly code: 'max'
  readonly max: number
}

export interface SourceSelectorMembersProps {
  readonly kind: 'members'
  readonly request: SourcePickRequest
  readonly enabled: boolean
  readonly members: readonly HelperMember[]
  readonly onMembersChange: (members: readonly HelperMember[]) => void
  readonly onRefuse: (reason: MemberRefuse | null) => void
  /** The host has a definite height: the picker fills it instead of capping at its own bound. */
  readonly fillHeight?: boolean
}

function listStateOf(
  devices: 'pending' | 'error' | 'success',
  capIndex: Known<ReadonlyMap<number, readonly string[]>>,
): DeviceListState {
  if (devices === 'pending' || capIndex.kind === 'pending') return 'pending'
  if (devices === 'error' || capIndex.kind === 'unknown') return 'failed'
  return 'answered'
}

function toMemberDevices(
  fleet: ReturnType<typeof toPickerDevices>,
  caps: ReadonlyMap<number, readonly string[]>,
): readonly MemberDevice[] {
  return fleet.map((row) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    role: row.role ?? null,
    location: row.location,
    parentDeviceId: row.parentDeviceId,
    addonId: row.addonId,
    stableId: row.stableId,
    caps: caps.get(row.id) ?? [],
  }))
}

function catalogFields(catalog: WireableCatalog): readonly MemberField[] {
  return catalog.caps.flatMap((entry) =>
    entry.fields.flatMap((field) => {
      if (field.item === true) return []
      return [{ cap: entry.cap, fieldPath: field.path, kind: field.kind }]
    }),
  )
}

function currentLabel(value: unknown, answered: boolean, unknownLabel: string): string {
  if (!answered) return '…'
  if (value === undefined || value === null) return unknownLabel
  return formatLiveValue(value, true)
}

interface MemberFieldSelectProps {
  readonly device: MemberDevice
  readonly request: SourcePickRequest
  readonly members: readonly HelperMember[]
  readonly onChoose: (field: MemberField) => void
}

const fieldKey = (field: { readonly cap: string; readonly fieldPath: string }): string =>
  `${field.cap}.${field.fieldPath}`

/** The tray control of one member: which reading of the device the group uses, with its current value. */
function MemberFieldSelect({
  device,
  request,
  members,
  onChoose,
}: MemberFieldSelectProps): ReactNode {
  const { t, i18n } = useTranslation()
  const wireable = useDeviceManagerGetWireableFields({ deviceId: device.id })
  const snapshot = useDeviceStateGetSnapshot({ deviceId: device.id })
  const catalog: WireableCatalog = liveWireableCatalog(
    wireable.status === 'success' ? wireable.data : { caps: [] },
    snapshot.status === 'success' ? snapshot.data : null,
  )
  const direct = directAcceptFields(catalogFields(catalog), request)
  const withoutHistory = unhistorisedFields(catalogFields(catalog), request)
  if (wireable.status === 'pending' || snapshot.status === 'pending') {
    return (
      <span role="status" className="text-caption text-foreground-subtle">
        {t('customize.picker.loadingFields')}
      </span>
    )
  }
  if (wireable.status === 'error') {
    return (
      <ErrorBox
        title={t('customize.picker.fieldsFailed')}
        message={wireable.error?.message ?? ''}
      />
    )
  }
  if (direct.length === 0) {
    return <span className="text-caption text-foreground-muted">{t('helper.noUsableValue')}</span>
  }
  const current = members.find(
    (member) =>
      member.source.addonId === device.addonId && member.source.stableId === device.stableId,
  )
  const options = direct.map((field) => {
    const value =
      snapshot.status === 'success'
        ? readPath(snapshot.data[field.cap], field.fieldPath)
        : undefined
    return {
      value: fieldKey(field),
      label: `${vocabularyFieldLabel(field.cap, field.fieldPath, i18n.language)} · ${currentLabel(
        value,
        snapshot.status === 'success',
        t('helper.valueUnknown'),
      )}`,
    }
  })
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <Select
        aria-label={t('helper.memberField')}
        placeholder={t('helper.memberFieldPlaceholder')}
        data-testid={`helper-member-field-${device.id}`}
        value={current === undefined ? '' : fieldKey(current)}
        options={options}
        onChange={(e) => {
          const field = direct.find((f) => fieldKey(f) === e.target.value)
          if (field !== undefined) onChoose(field)
        }}
      />
      {withoutHistory.length > 0 && (
        <span className="text-caption text-foreground-muted" data-testid="helper-no-history">
          {t('helper.noHistory')}
        </span>
      )}
    </span>
  )
}

export function SourceSelectorMembers({
  request,
  enabled,
  members,
  onMembersChange,
  onRefuse,
  fillHeight = false,
}: SourceSelectorMembersProps): ReactNode {
  const { t } = useTranslation()
  const index = useDeviceNameIndex()
  const nouns = useDeviceNameNouns()
  const [pickedIds, setPickedIds] = useState<readonly number[]>([])
  const [query, setQuery] = useState('')
  const devices = useDeviceManagerListAll({ projection: 'slim' })
  const fleet = useMemo(
    () => (devices.status === 'success' ? toPickerDevices(devices.data) : []),
    [devices.status, devices.data],
  )
  const caps = useMemo(() => acceptCaps(request), [request])
  const capIndex = useCapIndex(caps, enabled)
  const compatible = useMemo(
    () =>
      capIndex.kind === 'known'
        ? compatibleMemberDevices(toMemberDevices(fleet, capIndex.value), request)
        : [],
    [capIndex, fleet, request],
  )
  const listState = listStateOf(devices.status, capIndex)
  const withField = selectedIdsForMembers(members, compatible)
  // A ticked device whose field is still to be chosen has no member yet; it stays listed.
  const selected = [...pickedIds, ...withField.filter((id) => !pickedIds.includes(id))].filter(
    (id) => compatible.some((device) => device.id === id),
  )
  const labelOf = (device: MemberDevice): string => {
    const known = index?.byId.get(device.id)
    return known === undefined ? device.name : resolveDeviceLabel(known, 'compact', index, nouns)
  }
  const apply = (
    ids: readonly number[],
    choiceDeviceId: number | null,
    choice: { readonly cap: string; readonly fieldPath: string } | null,
  ): boolean => {
    if (capIndex.kind !== 'known') return false
    const result = applyMemberSelection({
      request,
      devices: compatible,
      selectedIds: ids,
      previous: members,
      choiceDeviceId,
      choice,
    })
    if (result.refused === 'max') {
      onRefuse({ code: 'max', max: request.max })
      return false
    }
    onRefuse(null)
    onMembersChange(result.members)
    return true
  }
  const setSelection = (ids: readonly number[]): void => {
    if (apply(ids, null, null)) setPickedIds(ids)
  }
  const toggle = (id: number): void =>
    setSelection(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  const items: readonly AddManyItem<number>[] = compatible.map((device) => ({
    id: device.id,
    name: labelOf(device),
    ...(device.location !== null ? { group: device.location } : {}),
  }))
  const groups = buildListing<number>({
    items,
    query,
    suggestedIds: [],
    suggestedTitle: '',
    ungroupedTitle: t('uiLibrary.addMany.ungrouped'),
  })
  const trayItems = selected.flatMap((id) => {
    const device = compatible.find((row) => row.id === id)
    if (device === undefined) return []
    return [
      {
        id,
        label: labelOf(device),
        ...(device.location !== null ? { detail: device.location } : {}),
        trailing: (
          <MemberFieldSelect
            device={device}
            request={request}
            members={members}
            onChoose={(field) => apply(union(selected, id), id, field)}
          />
        ),
      },
    ]
  })

  let list: ReactNode
  if (devices.status === 'error') {
    list = (
      <ErrorBox
        title={t('customize.picker.devicesFailed')}
        message={devices.error?.message ?? ''}
      />
    )
  } else if (capIndex.kind === 'unknown') {
    list = <ErrorBox title={t('customize.picker.devicesFailed')} message={capIndex.reason} />
  } else if (listState === 'pending') {
    list = (
      <p className="px-2 py-6 text-sm text-foreground-muted">{t('uiLibrary.addMany.loading')}</p>
    )
  } else if (groups.length === 0) {
    list = <p className="px-2 py-6 text-sm text-foreground-muted">{t('uiLibrary.addMany.none')}</p>
  } else {
    list = groups.map((group) => (
      <SelectionShellGroup key={group.key} title={group.title} count={group.items.length}>
        {group.items.map((item) => (
          <SelectionShellRow
            key={item.id}
            label={item.name}
            checked={selected.includes(item.id)}
            onToggle={() => toggle(item.id)}
          />
        ))}
      </SelectionShellGroup>
    ))
  }

  return (
    <SelectionShell
      testId="helper-member-picker"
      fill={fillHeight}
      search={
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('helper.memberSearch')}
          aria-label={t('uiLibrary.addMany.searchLabel')}
        />
      }
      note={t('helper.pickMembers')}
      selected={trayItems}
      onRemove={(id) => typeof id === 'number' && setSelection(selected.filter((x) => x !== id))}
      onClear={() => setSelection([])}
      emptyHint={t('helper.pickMembersHint')}
      listLabel={t('helper.pickMembers')}
    >
      {list}
    </SelectionShell>
  )
}

function union(ids: readonly number[], id: number): readonly number[] {
  return ids.includes(id) ? ids : [...ids, id]
}
