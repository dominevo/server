/** The search of both lists of the catalogue. */
import { Input } from '@dominevo/ui-library'
import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** Whether one of the texts has what is searched in it, in any case. */
export function useTextMatch(query: string): (...texts: readonly string[]) => boolean {
  const { i18n } = useTranslation()
  const wanted = query.trim().toLocaleLowerCase(i18n.language)
  return (...texts) => texts.some((text) => text.toLocaleLowerCase(i18n.language).includes(wanted))
}

export interface CatalogueSearchProps {
  readonly value: string
  readonly onChange: (value: string) => void
}

export function CatalogueSearch({ value, onChange }: CatalogueSearchProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Input
      type="search"
      searchHotkey={false}
      aria-label={t('dashboards.edit.search')}
      placeholder={t('dashboards.edit.search')}
      leftSlot={<Search className="size-4 text-foreground-subtle" aria-hidden />}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
