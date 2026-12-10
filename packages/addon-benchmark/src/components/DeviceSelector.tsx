/**
 * Per-node inference-device picker: the single-select chip row the run
 * target uses, and the friendly name of a probed device. The multi-select it
 * shared this file with fanned the removed Sustained Throughput tab out per
 * device (D646) and went with it.
 */

import { Selector, type SelectorOption } from '@dominevo/ui-library'
import { useMemo } from 'react'
import { useT } from '../i18n/index.js'

export interface DeviceOption {
  readonly key: string
  readonly label: string
  /** Live-probe reports the device usable right now. */
  readonly available: boolean
  /** Operator opt-in from the node's stored inferenceDevices map. */
  readonly enabled: boolean
}

/** Friendly accelerator name for a probed inference device. */
export function friendlyDeviceName(d: {
  readonly backend: string
  readonly device: string
  readonly format: string
}): string {
  const device = d.device.toLowerCase()
  const backend = d.backend.toLowerCase()
  if (device === 'npu') return 'NPU'
  if (device === 'gpu' || device === 'igpu') return 'iGPU'
  // i18n-ignore: accelerator product name, the same in every language
  if (backend === 'edgetpu' || d.format === 'tflite') return 'Coral'
  if (backend === 'cpu' || device === 'cpu') return 'CPU'
  return `${d.backend}:${d.device}`
}

/**
 * Single-accelerator picker — the Detection Pipeline tab runs ONE
 * `(node, deviceKey)` pair at a time, unlike the sustained bench which fans
 * one target out per selected device.
 *
 * `null` is meaningful and is not the same as "the first device": it emits a
 * run with NO `deviceKey`, which the executing node answers on its default
 * pool. An operator asking "why is 102 worse than 101" needs to be able to
 * say "on the device it really uses" AND "on whatever this node picks".
 */
interface SingleDeviceSelectorProps {
  readonly value: string | null
  readonly onChange: (next: string | null) => void
  readonly devices: readonly DeviceOption[]
  readonly disabled?: boolean
  /** Marked with a dot: the accelerator the selected camera is LIVE on. */
  readonly liveKey?: string | undefined
}

/** The "no deviceKey" entry; a real key never has this shape. */
const NODE_DEFAULT = '\u0000node-default'

export function SingleDeviceSelector({
  value,
  onChange,
  devices,
  disabled,
  liveKey,
}: SingleDeviceSelectorProps) {
  const { t } = useT()
  const options = useMemo(
    (): readonly SelectorOption[] => [
      {
        value: NODE_DEFAULT,
        label: t('common.nodeDefault'),
        detail: t('device.nodeDefaultTitle'),
      },
      ...devices.map(
        (d): SelectorOption => ({
          value: d.key,
          label: d.label,
          detail: d.key,
          disabled: !d.available,
        }),
      ),
    ],
    [devices, t],
  )
  return (
    <div className="space-y-1">
      <span className="block text-xs font-medium text-foreground-subtle">{t('device.label')}</span>
      <Selector
        kind="single"
        label={t('device.label')}
        options={options}
        value={value ?? NODE_DEFAULT}
        onChange={(next) => onChange(next === NODE_DEFAULT ? null : next)}
        disabled={disabled}
        emptyMessage={t('device.noAccelerators')}
        labels={{
          searchPlaceholder: t('selector.searchPlaceholder'),
          noMatches: t('selector.noMatches'),
        }}
        renderOption={(option) => (
          <span className="block">
            <span className="flex items-center gap-1.5">
              {option.value === liveKey && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-success"
                  title={t('device.liveForCamera')}
                />
              )}
              <span className="truncate">{option.label}</span>
            </span>
            {option.detail !== undefined && (
              <span className="block truncate text-label text-foreground-muted">
                {option.detail}
              </span>
            )}
          </span>
        )}
      />
      {devices.length === 0 && (
        <span className="text-xs text-foreground-subtle">{t('device.noAccelerators')}</span>
      )}
    </div>
  )
}
