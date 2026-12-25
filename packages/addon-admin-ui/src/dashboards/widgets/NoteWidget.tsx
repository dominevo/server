/** Words somebody left for the house. Plain text: nothing in it is read as markup. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type CoreWidgetProps, textSetting } from './widget-props'

export function NoteWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  const text = textSetting(widget, 'text')
  return (
    <div className="h-full overflow-y-auto bg-surface p-3">
      {title !== undefined && <p className="pb-1 text-sm font-semibold text-foreground">{title}</p>}
      <p className="whitespace-pre-line break-words text-sm text-foreground-muted">
        {text ?? t('dashboards.note.empty')}
      </p>
    </div>
  )
}
