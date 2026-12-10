/**
 * The sidebar footer's one account menu: My access, Language, Theme and Sign
 * out. The language and theme choices are the very ones the profile page and
 * the folded rail offer (`useLanguageOptions`, `useThemeOptions`).
 */
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  useThemeMode,
} from '@dominevo/ui-library'
import { Check, ChevronUp, LogOut, ShieldCheck, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'

import { useOwnLanguage } from '../../hooks/useOwnLanguage'
import { choiceOfLocale, localeOfChoice, useLanguageOptions } from './LanguageSelect'
import { useThemeOptions } from './ThemeSelect'

export interface UserMenuProps {
  readonly username: string
  /** Classes of the footer row the menu opens from. */
  readonly triggerClassName: string
  readonly onOpenMyAccess: () => void
  readonly onSignOut: () => void
}

function MenuHeading({ children }: { readonly children: string }): ReactElement {
  return (
    <div className="px-2 pb-0.5 pt-1.5 text-caption font-semibold uppercase tracking-wide text-foreground-subtle">
      {children}
    </div>
  )
}

export function UserMenu({
  username,
  triggerClassName,
  onOpenMyAccess,
  onSignOut,
}: UserMenuProps): ReactElement {
  const { t } = useTranslation()
  const own = useOwnLanguage()
  const theme = useThemeMode()
  const languages = useLanguageOptions()
  const themes = useThemeOptions()
  const currentLanguage = choiceOfLocale(own.language)
  const currentTheme = theme?.mode ?? 'system'
  return (
    <Dropdown>
      <DropdownTrigger className={triggerClassName} title={username}>
        <UserRound className="h-4 w-4 shrink-0" />
        <span className="flex-1 truncate text-left">{username}</span>
        <ChevronUp className="h-3.5 w-3.5 shrink-0 text-foreground-subtle" />
      </DropdownTrigger>
      <DropdownContent align="start" side="top" className="min-w-[200px]">
        <DropdownItem icon={ShieldCheck} onClick={onOpenMyAccess}>
          {t('system.myAccess', 'My access')}
        </DropdownItem>
        <MenuHeading>{t('language.label', 'Language')}</MenuHeading>
        {languages.map((option) => (
          <DropdownItem
            key={option.value}
            aria-checked={option.value === currentLanguage}
            className={
              option.value === currentLanguage ? 'text-primary-text font-semibold' : undefined
            }
            disabled={own.language === undefined || own.saving}
            onClick={() => {
              // save-discard: a personal display preference, applied at once
              void own.setLanguage(localeOfChoice(option.value))
            }}
          >
            <span className="flex-1">{option.label}</span>
            {option.value === currentLanguage && <Check className="h-3.5 w-3.5 shrink-0" />}
          </DropdownItem>
        ))}
        <MenuHeading>{t('theme.shortLabel', 'Theme')}</MenuHeading>
        {themes.map(({ value, label, icon: Icon }) => (
          <DropdownItem
            key={value}
            aria-checked={value === currentTheme}
            className={value === currentTheme ? 'text-primary-text font-semibold' : undefined}
            onClick={() => {
              // save-discard: a per-browser display preference, applied at once
              theme?.setMode(value)
            }}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">{label}</span>
            {value === currentTheme && <Check className="h-3.5 w-3.5 shrink-0" />}
          </DropdownItem>
        ))}
        <DropdownItem icon={LogOut} variant="danger" onClick={onSignOut}>
          {t('layouts.appLayout.signOut', 'Sign out')}
        </DropdownItem>
      </DropdownContent>
    </Dropdown>
  )
}
