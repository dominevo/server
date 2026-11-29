/**
 * Sidebar quick entry: a menu over the same choices as the profile page.
 * `triggerClassName` styles the expanded footer row or the folded rail.
 */
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  useThemeMode,
} from '@dominevo/ui-library'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ReactElement } from 'react'

import { useThemeOptions } from './ThemeSelect'

export interface ThemeMenuProps {
  readonly triggerClassName: string
}

export function ThemeMenu({ triggerClassName }: ThemeMenuProps): ReactElement {
  const { t } = useTranslation()
  const theme = useThemeMode()
  const options = useThemeOptions()
  const label = t('theme.label', 'Appearance')
  const current = theme?.mode ?? 'system'
  const TriggerIcon = (options.find((o) => o.value === current) ?? options[0]).icon
  return (
    <Dropdown>
      <DropdownTrigger className={triggerClassName} title={label} aria-label={label}>
        <TriggerIcon className="h-3.5 w-3.5 shrink-0" />
      </DropdownTrigger>
      <DropdownContent align="start" side="top" className="min-w-[160px]">
        {options.map(({ value, label: optionLabel, icon: Icon }) => (
          <DropdownItem
            key={value}
            aria-checked={value === current}
            className={value === current ? 'text-primary font-semibold' : undefined}
            onClick={() => {
              // save-discard: a per-browser display preference, applied at once
              theme?.setMode(value)
            }}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">{optionLabel}</span>
            {value === current && <Check className="h-3.5 w-3.5 shrink-0" />}
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  )
}
