/**
 * The trailing row menu of every Build table (automations, actions, schedulers,
 * scripts, composed devices, customizations): the library's `KebabMenu`, with
 * the trigger's click kept off the row (a row click opens the quick view).
 * Each table passes only its own entries; an "Edit" entry is the one every
 * table has (`editMenuItem`).
 */

import { KebabMenu, type KebabMenuItem } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { Pencil } from 'lucide-react'

export interface RowActionsMenuProps {
  readonly items: readonly KebabMenuItem[]
  /** Names the row for assistive technology and the tooltip. */
  readonly title: string
}

export function RowActionsMenu({ items, title }: RowActionsMenuProps) {
  return (
    <span
      className="inline-flex justify-end"
      data-testid="row-actions-menu"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <KebabMenu title={title} items={items} />
    </span>
  )
}

/** The "Edit" entry: opens the row's item directly in its editor. */
export function editMenuItem(t: TFunction, onEdit: () => void, disabled = false): KebabMenuItem {
  return { id: 'edit', label: t('common.edit', 'Edit'), icon: Pencil, disabled, onClick: onEdit }
}
