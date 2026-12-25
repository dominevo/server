/**
 * The shell every list choice sits in: a search field and the filter row on
 * top, a list that scrolls INSIDE a bounded height, and the picked items
 * always in view, each with a remove control (D1138).
 *
 * The layout follows the container's width: a column on the right when wide,
 * a strip of pills above the list when narrow (every pick, wrapping, with no
 * collapse), a bottom bar with a separate Selected view on a phone. The shell holds no selection of its own; the
 * caller owns the draft and passes the picked items.
 */
import { X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { TEXT_SECTION_LABEL } from '../../lib/responsive'
import { Button } from '../../primitives/button'
import { Checkbox } from '../../primitives/checkbox'
import { IconButton } from '../../primitives/icon-button'
import { InfoHint } from '../../primitives/info-hint'
import { Radio } from '../../primitives/radio'
import { type ShellLayout, useContainerLayout } from './use-container-layout'

export interface SelectionShellItem {
  readonly id: string | number
  readonly label: string
  /** The line under the label (area, state). */
  readonly detail?: string
  /** `warning`: a pick the list no longer offers (removed, unknown) — drawn in the warning tone. */
  readonly tone?: 'warning'
  /** A per-item control drawn in the tray row (a member's field select). */
  readonly trailing?: ReactNode
}

export interface SelectionShellProps {
  /** The search input. */
  readonly search: ReactNode
  /** The filter row, drawn under the search. */
  readonly filters?: ReactNode
  /** A line under the header (what the list is limited to). */
  readonly note?: ReactNode
  /** The list: rows and `SelectionShellGroup`s. It scrolls inside the shell. */
  readonly children: ReactNode
  readonly selected: readonly SelectionShellItem[]
  readonly onRemove: (id: string | number) => void
  readonly onClear?: () => void
  /** Shown in the tray when nothing is picked. */
  readonly emptyHint?: string
  /** Hint line above the tray rows. */
  readonly trayHint?: string
  /** Phone bottom bar: the confirm action. */
  readonly onConfirm?: () => void
  readonly confirmLabel?: string
  readonly confirmDisabled?: boolean
  readonly footer?: ReactNode
  /** Skip the width measurement. */
  readonly layout?: ShellLayout
  /** Reports the layout the shell settled on, so a host follows the same decision (no second breakpoint rule). */
  readonly onLayoutChange?: (layout: ShellLayout) => void
  /** Fill a host that has a definite height instead of capping at `min(70vh, 34rem)`. */
  readonly fill?: boolean
  readonly listLabel?: string
  readonly testId?: string
}

function RemoveButton({
  item,
  onRemove,
  className,
}: {
  readonly item: SelectionShellItem
  readonly onRemove: (id: string | number) => void
  readonly className: string
}): ReactNode {
  const t = useUiText()
  return (
    <IconButton
      variant="ghost"
      size="sm"
      icon={X}
      aria-label={t('uiLibrary.selectionShell.remove', 'Remove {{label}}', {
        label: item.label,
      })}
      className={className}
      onClick={() => onRemove(item.id)}
    />
  )
}

// Below `sm` (L1): a 44 px touch target, in a row and in a pill (it fills the 44 px pill).
// From `sm`: the dense 28 px.
const ROW_REMOVE = 'h-11 w-11 sm:h-7 sm:w-7'
const PILL_REMOVE = 'h-full w-11 sm:w-7'

function TrayRow({
  item,
  onRemove,
}: {
  readonly item: SelectionShellItem
  readonly onRemove: (id: string | number) => void
}): ReactNode {
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface px-2 py-1.5">
      <span className="flex min-w-32 flex-1 flex-col">
        <span
          className={cn(
            'truncate text-sm',
            item.tone === 'warning' ? 'text-warning' : 'text-foreground',
          )}
        >
          {item.label}
        </span>
        {item.detail !== undefined && (
          <span className="truncate text-xs text-foreground-muted">{item.detail}</span>
        )}
      </span>
      <RemoveButton item={item} onRemove={onRemove} className={ROW_REMOVE} />
      {item.trailing !== undefined && (
        <div className="order-last w-full min-w-0">{item.trailing}</div>
      )}
    </li>
  )
}

function Pill({
  item,
  onRemove,
}: {
  readonly item: SelectionShellItem
  readonly onRemove: (id: string | number) => void
}): ReactNode {
  return (
    <li
      className={cn(
        // A fixed height, so the strip's bound ends on a whole row: 2 x 44 px, or 3 x 28 px, plus gaps.
        'inline-flex h-11 max-w-full items-center gap-1 rounded-full border bg-surface pl-2.5 text-xs sm:h-7',
        item.tone === 'warning' ? 'border-warning text-warning' : 'border-border text-foreground',
      )}
    >
      <span className="truncate">{item.label}</span>
      <RemoveButton item={item} onRemove={onRemove} className={PILL_REMOVE} />
    </li>
  )
}

/** Enter in the search or on a row says nothing: in a form it would send the whole form. */
function keepFormUnsent(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault()
}

export function SelectionShell({
  search,
  filters,
  note,
  children,
  selected,
  onRemove,
  onClear,
  emptyHint,
  trayHint,
  onConfirm,
  confirmLabel,
  confirmDisabled = false,
  footer,
  layout: forcedLayout,
  onLayoutChange,
  fill = false,
  listLabel,
  testId,
}: SelectionShellProps): ReactNode {
  const t = useUiText()
  const rootRef = useRef<HTMLDivElement>(null)
  const layout = useContainerLayout(rootRef, forcedLayout)
  useEffect(() => onLayoutChange?.(layout), [layout, onLayoutChange])
  // A pill has no room for a per-item control: such items are full rows in the strip too.
  const hasTrailing = selected.some((item) => item.trailing !== undefined)
  const [trayView, setTrayView] = useState(false)
  const count = selected.length
  const selectedTitle = t('uiLibrary.selectionShell.selected', 'Selected · {{count}}', { count })
  const showTrayOnly = layout === 'phone' && trayView

  const clear =
    onClear !== undefined && count > 0 ? (
      <Button variant="ghost" size="sm" onClick={onClear}>
        {t('uiLibrary.selectionShell.clear', 'Clear')}
      </Button>
    ) : null

  const emptyText = emptyHint ?? t('uiLibrary.selectionShell.empty', 'Nothing picked yet.')
  const empty = <p className="px-2 py-4 text-xs text-foreground-muted">{emptyText}</p>
  const trayBody = (
    <>
      {trayHint !== undefined && (
        <p className="px-2 pb-1 text-xs text-foreground-muted">{trayHint}</p>
      )}
      {count === 0 ? (
        empty
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label={selectedTitle}>
          {selected.map((item) => (
            <TrayRow key={item.id} item={item} onRemove={onRemove} />
          ))}
        </ul>
      )}
    </>
  )

  const list = (
    <div
      role="group"
      aria-label={listLabel}
      data-testid="selection-shell-list"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
    >
      {children}
    </div>
  )

  return (
    <div
      ref={rootRef}
      data-testid={testId ?? 'selection-shell'}
      data-layout={layout}
      onKeyDown={keepFormUnsent}
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface',
        fill ? 'h-full' : 'h-full max-h-[min(70vh,34rem)]',
      )}
    >
      {!showTrayOnly && (
        <div className="flex flex-col gap-2 border-b border-border-subtle p-2">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">{search}</div>
            {note !== undefined && (
              <InfoHint align="end" testId="selection-shell-note">
                {note}
              </InfoHint>
            )}
          </div>
          {filters}
        </div>
      )}

      {layout === 'narrow' && (
        <section
          aria-label={selectedTitle}
          data-testid="selection-shell-strip"
          className="flex flex-col gap-1 border-b border-border-subtle px-2 py-1.5"
        >
          <div className="flex min-h-7 flex-wrap items-baseline justify-between gap-x-2">
            <h2 className="shrink-0 text-xs font-semibold text-foreground">{selectedTitle}</h2>
            {/* Nothing picked: the hint follows the title on its line; a long hint wraps, never ellipsises. */}
            {count === 0 ? (
              <p className="min-w-0 flex-1 text-xs text-foreground-muted">{emptyText}</p>
            ) : (
              clear
            )}
          </div>
          {count > 0 && (
            <ul
              className={cn(
                'overflow-y-auto overscroll-contain',
                hasTrailing ? 'flex max-h-48 flex-col gap-1.5' : 'flex max-h-24 flex-wrap gap-1',
              )}
            >
              {selected.map((item) =>
                hasTrailing ? (
                  <TrayRow key={item.id} item={item} onRemove={onRemove} />
                ) : (
                  <Pill key={item.id} item={item} onRemove={onRemove} />
                ),
              )}
            </ul>
          )}
        </section>
      )}

      {layout === 'wide' && (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_20rem]">
          {list}
          <aside
            aria-label={selectedTitle}
            data-testid="selection-shell-tray"
            className="flex min-h-0 flex-col border-l border-border-subtle bg-background-elevated"
          >
            <div className="flex items-center justify-between px-3 py-2">
              <h2 className="text-sm font-semibold text-foreground">{selectedTitle}</h2>
              {clear}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
              {trayBody}
            </div>
          </aside>
        </div>
      )}

      {layout === 'narrow' && list}

      {layout === 'phone' &&
        (trayView ? (
          <section
            aria-label={selectedTitle}
            data-testid="selection-shell-tray"
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex items-center justify-between px-3 py-2">
              <h2 className={TEXT_SECTION_LABEL}>{selectedTitle}</h2>
              {clear}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
              {trayBody}
            </div>
          </section>
        ) : (
          list
        ))}

      {layout === 'phone' && (
        <div
          data-testid="selection-shell-bar"
          className="flex items-center gap-2 border-t border-border-subtle p-2"
        >
          <Button
            variant={trayView ? 'primary' : 'outline'}
            className="min-h-11 flex-1"
            aria-pressed={trayView}
            onClick={() => setTrayView((open) => !open)}
          >
            {selectedTitle}
          </Button>
          {onConfirm !== undefined && (
            <Button className="min-h-11 flex-1" disabled={confirmDisabled} onClick={onConfirm}>
              {confirmLabel ?? t('uiLibrary.selectionShell.confirm', 'Confirm')}
            </Button>
          )}
        </div>
      )}

      {footer !== undefined && layout !== 'phone' && (
        <div className="border-t border-border-subtle p-2">{footer}</div>
      )}
    </div>
  )
}

export interface SelectionShellGroupProps {
  readonly title: string
  readonly count?: number
  /** Controls at the end of the header (All / None). */
  readonly actions?: ReactNode
  readonly children: ReactNode
}

/**
 * A titled run of rows. The header is NOT sticky: it scrolls away with its own
 * group, so two short groups never stack their headers at the top of the list.
 * An empty title draws the rows alone.
 */
export function SelectionShellGroup({
  title,
  count,
  actions,
  children,
}: SelectionShellGroupProps): ReactNode {
  return (
    <section aria-label={title === '' ? undefined : title}>
      {title !== '' && (
        <div className="flex items-center justify-between gap-2 px-2 pb-1 pt-2">
          <h3 className={TEXT_SECTION_LABEL}>
            {count === undefined ? title : `${title} · ${count}`}
          </h3>
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

export interface SelectionShellRowProps {
  readonly label: string
  readonly detail?: string
  readonly aside?: string
  readonly checked: boolean
  readonly disabled?: boolean
  /** One pick at a time: a radio instead of a checkbox. */
  readonly single?: boolean
  readonly onToggle: () => void
}

/** One checkable row of the list. */
export function SelectionShellRow({
  label,
  detail,
  aside,
  checked,
  disabled = false,
  single = false,
  onToggle,
}: SelectionShellRowProps): ReactNode {
  return (
    <label
      className={cn(
        'flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5',
        disabled ? 'opacity-60' : 'cursor-pointer hover:bg-surface-hover',
      )}
    >
      {single ? (
        <Radio checked={checked} disabled={disabled} onChange={onToggle} />
      ) : (
        <Checkbox checked={checked} disabled={disabled} onChange={onToggle} />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{label}</span>
        {detail !== undefined && (
          <span className="truncate text-xs text-foreground-muted">{detail}</span>
        )}
      </span>
      {aside !== undefined && <span className="text-xs text-foreground-muted">{aside}</span>}
    </label>
  )
}
