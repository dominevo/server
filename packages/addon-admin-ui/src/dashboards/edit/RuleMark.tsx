/**
 * The visibility rules in the editor, which draws every widget: one hidden now is faded and says why,
 * one that is shown by a rule says that it has one.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { Badge, cn } from '@dominevo/ui-library'
import { Eye, EyeOff } from 'lucide-react'
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { hasRule } from '../model/visibility'
import { ControlsHidden } from '../widgets/TileCard'

/** By the id of the widget, why it is hidden now; one that is shown is not there. */
export const HiddenNow = createContext<ReadonlyMap<string, string>>(new Map())

export interface RuleMarkProps {
  readonly widget: DashboardWidget
  readonly children: ReactNode
}

export function RuleMark({ widget, children }: RuleMarkProps): ReactNode {
  const { t } = useTranslation()
  const why = useContext(HiddenNow).get(widget.id)
  const selected = useContext(ControlsHidden)
  const label = t('dashboards.edit.hidden.hasRule')
  // One shape for all, or a widget that hides would be made anew.
  return (
    <div className="relative h-full">
      <div className={cn('h-full', why !== undefined && 'opacity-35')}>{children}</div>
      {why !== undefined && (
        <>
          <div
            aria-hidden
            className="absolute inset-0 rounded-2xl border border-dashed border-foreground-subtle"
          />
          <span className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)]">
            <Badge style="fill" icon={<EyeOff className="size-3 shrink-0" aria-hidden />}>
              <span className="truncate">{why}</span>
            </Badge>
          </span>
        </>
      )}
      {why === undefined && !selected && hasRule(widget) && (
        <span
          role="img"
          aria-label={label}
          title={label}
          className="absolute bottom-2 left-2 grid size-6 place-items-center rounded-md bg-surface text-foreground-muted"
        >
          <Eye className="size-3.5" aria-hidden />
        </span>
      )}
    </div>
  )
}
