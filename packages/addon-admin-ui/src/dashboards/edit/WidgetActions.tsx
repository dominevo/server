/** What can be done with the selected widget, where its controls are when nobody edits. */
import { IconButton } from '@dominevo/ui-library'
import { Copy, SlidersHorizontal, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface WidgetActionsProps {
  readonly name: string
  /** Absent for a widget this version cannot draw: it does not know its settings. */
  readonly onSettings: (() => void) | undefined
  /** Absent where there is no room for one more. */
  readonly onCopy: (() => void) | undefined
  readonly onDelete: () => void
}

export function WidgetActions(props: WidgetActionsProps): ReactNode {
  const { name, onSettings, onCopy, onDelete } = props
  const { t } = useTranslation()
  return (
    <div className="flex gap-0.5 rounded-lg border border-border-strong bg-surface p-0.5 shadow-md">
      {onSettings && (
        <IconButton
          type="button"
          variant="ghost"
          icon={SlidersHorizontal}
          aria-label={t('dashboards.edit.settings.open', { name })}
          onClick={onSettings}
        />
      )}
      {onCopy && (
        <IconButton
          type="button"
          variant="ghost"
          icon={Copy}
          aria-label={t('dashboards.edit.copy', { name })}
          onClick={onCopy}
        />
      )}
      <IconButton
        type="button"
        variant="ghost"
        icon={Trash2}
        aria-label={t('dashboards.edit.delete', { name })}
        onClick={onDelete}
        className="text-danger"
      />
    </div>
  )
}
