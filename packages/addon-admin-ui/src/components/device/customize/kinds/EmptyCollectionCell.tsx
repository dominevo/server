/**
 * The collection sections (linked devices, linked cameras, linked actions,
 * triggers) share ONE Add: a `SectionAddButton` on the section header line, in
 * the Actions column, empty or not. The body of an empty section is only "None".
 */
import { Button } from '@dominevo/ui-library'
import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export function EmptyCollectionCell(): ReactNode {
  const { t } = useTranslation()
  return <span className="text-xs text-foreground-subtle">{t('customize.assign.none')}</span>
}

export interface SectionAddButtonProps {
  readonly onAdd: () => void
  readonly disabled?: boolean
  readonly testId: string
}

/** The one Add of a collection section, on its header line whether the section is empty or not. */
export function SectionAddButton({ onAdd, disabled, testId }: SectionAddButtonProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Button
      variant="outline"
      size="sm"
      className="whitespace-nowrap"
      disabled={disabled === true}
      data-testid={testId}
      onClick={onAdd}
    >
      <Plus className="h-3.5 w-3.5" aria-hidden />
      {t('customize.assign.add')}
    </Button>
  )
}
