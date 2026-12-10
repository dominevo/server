/**
 * Wireable field list for assignment pickers (`sourceFor` fit). Extension
 * dialogs use {@link SourceSelector} instead (D944 §5).
 */
import { liveWireableCatalog } from './source-picker-model'
import type { CompositionFieldKind, CompositionSourceRef } from '@dominevo/types'
import {
  Button,
  DeviceName,
  ErrorBox,
  SelectorInlineList,
  type SelectorOption,
  useDeviceLabel,
  useDeviceManagerGetWireableFields,
  useDeviceStateGetSnapshot,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SourcePick } from './source-picker-pick'
import { formatLiveValue, type PickerDevice, pickerFieldRows } from './source-picker-model'

export interface DeviceFieldsProps {
  readonly device: PickerDevice
  readonly targetKind: CompositionFieldKind | null
  readonly selected?: { readonly cap: string; readonly path: string } | null
  readonly onPick: (pick: SourcePick) => void
  readonly onBack: () => void
}

export function DeviceFields({
  device,
  targetKind,
  selected,
  onPick,
  onBack,
}: DeviceFieldsProps): ReactNode {
  const { t } = useTranslation()
  const catalog = useDeviceManagerGetWireableFields({ deviceId: device.id })
  const snapshot = useDeviceStateGetSnapshot({ deviceId: device.id })
  if (catalog.status === 'pending') {
    return (
      <p role="status" className="text-caption text-foreground-subtle">
        {t('customize.picker.loadingFields')}
      </p>
    )
  }
  if (catalog.status === 'error') {
    return (
      <ErrorBox title={t('customize.picker.fieldsFailed')} message={catalog.error?.message ?? ''} />
    )
  }
  const live = snapshot.status === 'success' ? snapshot.data : null
  const rows = pickerFieldRows(device, liveWireableCatalog(catalog.data, live), live, targetKind)
  const hidden = rows.filter((r) => r.source === null).length
  const ref: CompositionSourceRef = { addonId: device.addonId, stableId: device.stableId }
  const liveValues = snapshot.status === 'success'
  const pickable = new Map<string, SourcePick>()
  const options: SelectorOption[] = []
  for (const r of rows) {
    if (r.source === null) continue
    const value = `${r.cap}.${r.path}`
    pickable.set(value, {
      device,
      ref,
      cap: r.cap,
      path: r.path,
      kind: r.kind,
      source: r.source,
      value: r.value,
    })
    options.push({ value, label: value, detail: formatLiveValue(r.value, liveValues) })
  }
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="h-auto px-0 text-caption text-primary-text"
        onClick={onBack}
      >
        ← <DeviceName device={device} form="compact" />
      </Button>
      {snapshot.status === 'error' && (
        <p role="alert" className="text-caption text-warning">
          {t('customize.picker.valuesFailed', {
            reason: snapshot.error?.message ?? '',
          })}
        </p>
      )}
      <SelectorInlineList
        kind="single"
        label={t('customize.picker.fields')}
        options={options}
        value={
          selected !== undefined && selected !== null ? `${selected.cap}.${selected.path}` : null
        }
        onPick={(value) => {
          const row = pickable.get(value)
          if (row !== undefined) onPick(row)
        }}
        emptyMessage={t('customize.picker.noFields')}
        labels={{
          searchPlaceholder: t('customize.picker.searchFields'),
          noMatches: t('customize.picker.noFieldMatches'),
        }}
        renderOption={(option) => (
          <span className="flex justify-between gap-2 text-caption">
            <span className="font-mono">{option.label}</span>
            <span>{option.detail}</span>
          </span>
        )}
      />
      {hidden > 0 && targetKind !== null && (
        <p className="text-caption text-foreground-subtle">
          {t('customize.picker.hidden', {
            count: hidden,
            kind: t(`customize.kinds.${targetKind}`),
          })}
        </p>
      )}
    </div>
  )
}
