/**
 * The language choice: "Automatic (browser)" plus every shipped locale in its
 * own name. Shared by the profile page and the sidebar quick menu; both write
 * through `useOwnLanguage`, so they cannot disagree.
 */
import { LOCALE_DESCRIPTORS, SUPPORTED_LOCALES, isLocale, type Locale } from '@dominevo/types'
import { Select } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'

import { useOwnLanguage } from '../../hooks/useOwnLanguage'

const AUTOMATIC = 'auto'

export function useLanguageOptions(): readonly { value: string; label: string }[] {
  const { t } = useTranslation()
  return [
    { value: AUTOMATIC, label: t('language.automatic', 'Automatic (browser)') },
    ...SUPPORTED_LOCALES.map((locale) => ({
      value: locale,
      label: LOCALE_DESCRIPTORS[locale].displayName,
    })),
  ]
}

export function localeOfChoice(choice: string): Locale | null {
  return isLocale(choice) ? choice : null
}

export function choiceOfLocale(language: Locale | null | undefined): string {
  return language ?? AUTOMATIC
}

export function LanguageSelect(): ReactElement {
  const { t } = useTranslation()
  const own = useOwnLanguage()
  const options = useLanguageOptions()
  return (
    <Select
      aria-label={t('language.label', 'Language')}
      value={choiceOfLocale(own.language)}
      disabled={own.language === undefined || own.saving}
      options={[...options]}
      onChange={(e) => {
        // save-discard: a personal display preference, applied at once like the unit choice
        void own.setLanguage(localeOfChoice(e.target.value))
      }}
    />
  )
}
