/**
 * Pure mapping from the caps a washer, a dryer or a dishwasher binds to the
 * appliance scene's model — kept out of the components so each rule is
 * tested on its own.
 */

import { DeviceType, type DishwasherStatus, programDisplayLabel } from '@dominevo/types'
import type { UiTextFn } from '../../../contexts/ui-text'
import { formatLocaleTime } from '../../../lib/format-locale'
import type { ApplianceKind } from '../illustrations/ApplianceIllustration'
import type { ApplianceProgramModel } from '../scenes/appliance/model'

// The phase of the machine and a programme's name are one rule with the app's page (planning#1422).
export { dishwasherPhase, plugAppliancePhase, programDisplayLabel } from '@dominevo/types'

export function applianceKindOf(deviceType: string | null): ApplianceKind {
  if (deviceType === DeviceType.Dryer) return 'dryer'
  if (deviceType === DeviceType.Dishwasher) return 'dish'
  return 'washer'
}

/** One program the cap's `getOptions` names: `key` is what `setProgram` takes, `name` is its display label. */
export interface DishwasherProgramName {
  readonly key: string
  readonly name: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Programs from a `getOptions` answer. Anything else is an empty catalogue. */
export function programNamesFromOptions(value: unknown): readonly DishwasherProgramName[] {
  if (!isRecord(value) || !Array.isArray(value['programs'])) return []
  const names: DishwasherProgramName[] = []
  for (const row of value['programs']) {
    if (!isRecord(row)) continue
    const key = row['key']
    const name = row['name']
    if (typeof key !== 'string' || typeof name !== 'string' || key === '') continue
    names.push({ key, name })
  }
  return names
}

export function dishwasherPrograms(
  status: DishwasherStatus,
  selectable: boolean,
  catalog: readonly DishwasherProgramName[] = [],
): ApplianceProgramModel | null {
  const selected = status.selectedProgram ?? status.program
  const names =
    status.availablePrograms.length > 0
      ? status.availablePrograms
      : selected === null
        ? []
        : [selected]
  if (names.length === 0) return null
  const byKey = new Map(catalog.map((program) => [program.key, program.name]))
  return {
    options: names.map((name) => ({
      id: name,
      label: programDisplayLabel(name, byKey.get(name) ?? null),
      minutes: null,
    })),
    selected,
    selectable: selectable && status.availablePrograms.length > 1,
  }
}

/** Why the machine refuses a remote start, or null when it may start. */
export function dishwasherStartBlocked(status: DishwasherStatus, t: UiTextFn): string | null {
  if (status.doorOpen === true) return t('uiLibrary.deviceCard.appliance.doorOpen', 'Door open')
  if (status.remoteStartAllowed === false)
    return t(
      'uiLibrary.deviceCard.appliance.remoteStartOff',
      'Remote start is not enabled on the machine',
    )
  return null
}

/** The wall-clock end of a cycle with `remainingSec` to go ("11:58"). */
export function cycleEndsAt(remainingSec: number, now: number = Date.now()): string {
  return formatLocaleTime(now + remainingSec * 1000, {
    hour: '2-digit',
    minute: '2-digit',
  })
}
