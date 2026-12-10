/**
 * <DeviceBatchActionsBar> — responsive wrapper around <DeviceBatchToolbar>.
 *
 * Surfaces the available bulk actions once devices are selected:
 *   - L2+ (`sm` and up): the toolbar renders inline as a row of buttons.
 *   - L1 (`< sm`): a compact "Actions · N" trigger opens a popover that
 *     hosts the SAME <DeviceBatchToolbar>, so the action logic (inline
 *     delete-confirm, clear) is reused verbatim — never forked.
 *
 * Renders nothing while the selection is empty (delegated to the toolbar).
 */
import { useUiText } from '../../contexts/ui-text'
import { useSelectorPresentation } from '../../hooks/use-selector-presentation'
import { SelectorSurface } from '../../selector/web/SelectorSurface'
import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { DeviceBatchToolbar } from './batch-toolbar'

export interface DeviceBatchActionsBarProps {
  readonly selectedIds: ReadonlySet<number>
  readonly onClear: () => void
  readonly remove: (input: { deviceId: number }) => void
  readonly disable: (input: { deviceId: number }) => void
  readonly enable: (input: { deviceId: number }) => void
}

export function DeviceBatchActionsBar(props: DeviceBatchActionsBarProps): ReactNode {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const presentation = useSelectorPresentation()
  const count = props.selectedIds.size

  if (count === 0) return null

  return (
    <>
      {/* L2+ — full toolbar row. Hidden below sm. */}
      <div className="hidden sm:block">
        <DeviceBatchToolbar {...props} />
      </div>

      {/* L1 — compact menu. Hidden at sm+. */}
      <div data-testid="batch-actions-compact" className="sm:hidden">
        <SelectorSurface
          label={t('uiLibrary.deviceBatchActionsBar.actions', 'Actions · {{count}}', { count })}
          open={open}
          onOpenChange={setOpen}
          presentation={presentation}
          trigger={
            <>
              <span>
                {t('uiLibrary.deviceBatchActionsBar.actions', 'Actions · {{count}}', { count })}
              </span>
              <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
            </>
          }
          triggerClassName="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-primary/40 bg-primary/15 text-caption font-medium text-primary-text"
          popupRole="menu"
          wrapperClassName="inline-block"
          align="start"
        >
          <DeviceBatchToolbar {...props} />
        </SelectorSurface>
      </div>
    </>
  )
}
