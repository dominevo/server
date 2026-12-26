import type { HeroLabels } from '@dominevo/ui-library'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

/** The hero card's strings in the admin UI's language (`deviceHero.*`, en + it in the admin catalog). */
export function useHeroLabels(): HeroLabels {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  return useMemo((): HeroLabels => {
    return {
      noValue: t('deviceHero.model.noValue', '–'),
      callFailed: t('deviceHero.model.callFailed', 'The device did not accept the command'),
      historyTooltip: t('deviceHero.utility.history.tooltip', 'Opens the history of this device.'),
      consumables: {
        label: t('deviceHero.utility.consumables.label', 'Consumables'),
        low: (count) => t('deviceHero.utility.consumables.low', '{{count}} low', { count }),
        ok: t('deviceHero.utility.consumables.ok', 'OK'),
        tooltip: t(
          'deviceHero.utility.consumables.tooltip',
          'Shows the level of each consumable and which ones need attention.',
        ),
      },
      power: {
        label: t('deviceHero.utility.power.label', 'Power source'),
        on: t('deviceHero.utility.power.on', 'On'),
        off: t('deviceHero.utility.power.off', 'Off'),
        tooltip: t(
          'deviceHero.utility.power.tooltip',
          'Opens a menu to cut or restore the power feeding this device, or to restart it.',
        ),
        tooltipReadOnly: t(
          'deviceHero.utility.power.tooltipReadOnly',
          'Whether the power source feeding this device is on. Your session cannot change it.',
        ),
      },
    }
    // `t` changes with the language; `language` keeps the memo honest when it does not.
  }, [t, language])
}
