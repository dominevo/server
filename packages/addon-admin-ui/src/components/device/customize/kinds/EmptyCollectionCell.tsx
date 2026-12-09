/**
 * The body of an empty collection section (linked devices, linked cameras,
 * triggers): "None" and, when the collection can take one, an Add button that
 * runs the SAME opener as the "+ Add customization" menu entry. A section that
 * lists entries gets the same opener as a `SectionAddButton` on its header line.
 */
import { Button } from '@dominevo/ui-library'
import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface EmptyCollectionCellProps {
  /** The menu entry's opener; absent when the collection cannot take one now. */
  readonly onAdd?: () => void
  readonly testId: string
}

export function EmptyCollectionCell({ onAdd, testId }: EmptyCollectionCellProps): ReactNode {
  const { t } = useTranslation()
  return (
    <span className="flex items-center gap-2">
      <span className="text-xs text-foreground-subtle">{t('customize.assign.none')}</span>
      {onAdd !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          className="whitespace-nowrap"
          data-testid={testId}
          onClick={onAdd}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          {t('customize.assign.add')}
        </Button>
      )}
    </span>
  )
}

export interface SectionAddButtonProps {
  readonly onAdd: () => void
  readonly disabled?: boolean
  readonly testId: string
}

/** The Add of a section that already lists entries; the empty one carries its own (above). */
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
