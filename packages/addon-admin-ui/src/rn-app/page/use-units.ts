/** The person's own scale of temperature and measures, from the account. */
import {
  readUnitPreferences,
  UNIT_PREFERENCES_NAMESPACE,
  type UnitPreferences,
} from '@dominevo/ui-library/headless'
import { useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { useWidgetRead } from '../../dashboards/data/widget-read'
import { createPreferenceReads } from '../hub-reads'

const UNITS_READ_MS = 5 * 60_000

/** `null` until it is answered, and while it cannot be: nothing is claimed to be converted. */
export function useUnits(): UnitPreferences | null {
  const client = useCapClient()
  const preferences = useMemo(() => createPreferenceReads(client), [client])
  const units = useWidgetRead({
    key: ['unit-preferences'],
    everyMs: UNITS_READ_MS,
    read: async () =>
      readUnitPreferences(await preferences.valueOf(UNIT_PREFERENCES_NAMESPACE)).value,
  })
  return units.status === 'ok' ? units.data : null
}
