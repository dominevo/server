/** The person's own scale of temperature and measures, from the account. */
import {
  DEFAULT_UNIT_PREFERENCES,
  readUnitPreferences,
  UNIT_PREFERENCES_NAMESPACE,
  type UnitPreferences,
} from '@dominevo/ui-library/headless'
import { useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { useWidgetRead } from '../../dashboards/data/widget-read'
import { createPreferenceReads } from '../hub-reads'

const UNITS_READ_MS = 5 * 60_000

/** Metric and °C until it is answered: no reading is withheld for it. */
export function useUnits(): UnitPreferences {
  const client = useCapClient()
  const preferences = useMemo(() => createPreferenceReads(client), [client])
  const units = useWidgetRead({
    key: ['unit-preferences'],
    everyMs: UNITS_READ_MS,
    read: async () =>
      readUnitPreferences(await preferences.valueOf(UNIT_PREFERENCES_NAMESPACE)).value,
  })
  return units.status === 'ok' ? units.data : DEFAULT_UNIT_PREFERENCES
}
