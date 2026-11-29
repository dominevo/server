/**
 * The appearance choice: Automatic (system), Light or Dark. Shared by the
 * profile page and the sidebar quick menu; both write through `useThemeMode`.
 * The theme is a per-browser preference, never stored on the profile.
 */
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react'
import { Select, useThemeMode } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'

export interface ThemeOption {
  readonly value: ThemeChoice
  readonly label: string
  readonly icon: LucideIcon
}

export function isThemeChoice(value: string): value is ThemeChoice {
  return value === 'system' || value === 'light' || value === 'dark'
}

export function useThemeOptions(): readonly ThemeOption[] {
  const { t } = useTranslation()
  return [
    { value: 'system', label: t('theme.automatic', 'Automatic (system)'), icon: Monitor },
    { value: 'light', label: t('theme.light', 'Light'), icon: Sun },
    { value: 'dark', label: t('theme.dark', 'Dark'), icon: Moon },
  ]
}

export function ThemeSelect(): ReactElement {
  const { t } = useTranslation()
  const theme = useThemeMode()
  const options = useThemeOptions()
  return (
    <Select
      aria-label={t('theme.label', 'Appearance')}
      value={theme?.mode ?? 'system'}
      options={options.map(({ value, label }) => ({ value, label }))}
      onChange={(e) => {
        // save-discard: a per-browser display preference, applied at once
        if (isThemeChoice(e.target.value)) theme?.setMode(e.target.value)
      }}
    />
  )
}
