/**
 * Sidebar quick entry: a menu over the same choices as the profile page.
 * `variant="icon"` is the expanded footer row, `"sidebar"` the folded rail.
 */
import { Languages } from 'lucide-react'
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'

import { useOwnLanguage } from '../../hooks/useOwnLanguage'
import { choiceOfLocale, localeOfChoice, useLanguageOptions } from './LanguageSelect'

export interface LanguageMenuProps {
  readonly triggerClassName: string
  /** Write the label beside the icon (the expanded sidebar footer). */
  readonly showLabel?: boolean
}

export function LanguageMenu({
  triggerClassName,
  showLabel = false,
}: LanguageMenuProps): ReactElement {
  const { t } = useTranslation()
  const own = useOwnLanguage()
  const options = useLanguageOptions()
  const label = t('language.label', 'Language')
  const current = choiceOfLocale(own.language)
  return (
    <Dropdown>
      <DropdownTrigger
        className={triggerClassName}
        title={label}
        aria-label={label}
        disabled={own.language === undefined}
      >
        <Languages className="h-4 w-4 shrink-0" />
        {showLabel && <span className="flex-1 truncate text-left">{label}</span>}
      </DropdownTrigger>
      <DropdownContent align="start" side="top" className="min-w-[160px]">
        {options.map((option) => (
          <DropdownItem
            key={option.value}
            className={option.value === current ? 'text-primary-text font-semibold' : undefined}
            disabled={own.saving}
            onClick={() => {
              // save-discard: a personal display preference, applied at once
              void own.setLanguage(localeOfChoice(option.value))
            }}
          >
            {option.label}
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  )
}
