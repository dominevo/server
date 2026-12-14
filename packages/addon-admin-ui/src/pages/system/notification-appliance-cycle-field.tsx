/**
 * "Cycle floor" (`applianceCycle` valueType, planning#1224) — a finished
 * appliance cycle shorter than a minimum duration, or using less than a minimum
 * energy, is not announced.
 *
 * Edits a draft of `conditions.applianceCycle` only; the rule saves through the
 * dialog's Save / Discard like every other condition. A blank field is ABSENT —
 * "no floor" — never `0`; `0` is written only when the operator types it. The
 * duration is typed in minutes (`DurationInput`) and stored in seconds.
 */
import type { NcApplianceCycleFloor } from '@dominevo/types'
import { DurationInput, Input } from '@dominevo/ui-library'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/** The text a stored energy floor shows — empty when the field is absent. */
function kwhText(kwh: number | undefined): string {
  return kwh === undefined ? '' : String(kwh)
}

/** `''` is absent (`undefined`); a non-negative finite number is its value; anything else is `null` (refused). */
export function parseFloorInput(raw: string): number | undefined | null {
  const text = raw.trim()
  if (text === '') return undefined
  const n = Number(text)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** The floor with `patch` applied; an empty result is `undefined` (the key leaves the rule). */
export function withFloorPatch(
  value: NcApplianceCycleFloor | undefined,
  patch: Partial<NcApplianceCycleFloor>,
  clear: readonly (keyof NcApplianceCycleFloor)[],
): NcApplianceCycleFloor | undefined {
  const next: NcApplianceCycleFloor = { ...value, ...patch }
  for (const key of clear) delete next[key]
  return Object.keys(next).length === 0 ? undefined : next
}

interface ApplianceCycleFieldProps {
  readonly value: NcApplianceCycleFloor | undefined
  readonly onChange: (next: NcApplianceCycleFloor | undefined) => void
}

export function ApplianceCycleField({ value, onChange }: ApplianceCycleFieldProps) {
  const { t } = useTranslation()
  const [kwh, setKwh] = useState(kwhText(value?.minEnergyKwh))
  const [kwhInvalid, setKwhInvalid] = useState(false)
  const editKwh = (raw: string): void => {
    setKwh(raw)
    const parsed = parseFloorInput(raw)
    setKwhInvalid(parsed === null)
    if (parsed === null) return
    onChange(
      parsed === undefined
        ? withFloorPatch(value, {}, ['minEnergyKwh'])
        : withFloorPatch(value, { minEnergyKwh: parsed }, []),
    )
  }
  return (
    <div className="space-y-2" data-testid="condition-appliance-cycle">
      <div className="flex flex-wrap items-center gap-3 text-caption text-foreground-muted">
        <span className="flex items-center gap-1">
          {t('system.notificationApplianceCycle.minDuration', 'Minimum duration (min)')}
          <DurationInput
            optional
            value={value?.minDurationSec}
            units={['minutes']}
            min={0}
            aria-label={t(
              'system.notificationApplianceCycle.minDuration',
              'Minimum duration (min)',
            )}
            testIdPrefix="appliance-cycle-duration"
            onChange={(minDurationSec) =>
              onChange(
                minDurationSec === undefined
                  ? withFloorPatch(value, {}, ['minDurationSec'])
                  : withFloorPatch(value, { minDurationSec }, []),
              )
            }
          />
        </span>
        <label className="flex items-center gap-1">
          {t('system.notificationApplianceCycle.minEnergy', 'Minimum energy (kWh)')}
          <Input
            type="number"
            min={0}
            step="any"
            className="w-24"
            value={kwh}
            onChange={(e) => editKwh(e.target.value)}
            onBlur={() => {
              setKwh(kwhText(value?.minEnergyKwh))
              setKwhInvalid(false)
            }}
            data-testid="appliance-cycle-min-energy"
          />
        </label>
      </div>
      {kwhInvalid && (
        <p className="text-caption text-danger" data-testid="appliance-cycle-error">
          {t(
            'system.notificationApplianceCycle.nonNegative',
            'Enter a number of 0 or more, or leave it empty for no minimum.',
          )}
        </p>
      )}
    </div>
  )
}
