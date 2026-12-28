/** The search of both lists of the catalogue. */
import { tolerantQuery } from '@dominevo/types'
import { Input } from '@dominevo/ui-library'
import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** Whether the texts answer what is searched, by the search every selection component shares. */
export function textMatch(query: string): (...texts: readonly string[]) => boolean {
  const search = tolerantQuery(query)
  return (name = '', ...details) => search.score({ name, details }) !== null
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
