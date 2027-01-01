/** The words the editor draws a chip with. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditedChipWords } from './edited-chip'

export function useChipWords(): EditedChipWords {
  const { t, i18n } = useTranslation()
  return useMemo(
    () => ({
      language: i18n.language,
      unknown: t('dashboards.tile.unknown'),
      offline: t('dashboards.tile.offline'),
      unknownChip: t('dashboards.edit.chips.unknown'),
      missing: t('dashboards.edit.chips.missing'),
      battery: t('dashboards.edit.chips.battery'),
      people: t('dashboards.chips.people'),
      peopleCount: (count) => t('dashboards.edit.chips.people', { count }),
    }),
    [t, i18n.language],
  )
}
