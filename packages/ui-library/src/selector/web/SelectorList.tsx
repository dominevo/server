import { Check } from 'lucide-react'
import {
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { Skeleton } from '../../primitives/skeleton'
import {
  TYPE_AHEAD_RESET_MS,
  findByPrefix,
  firstEnabled,
  lastEnabled,
  nextEnabled,
} from '../core/selector-keyboard'
import { filterSelectorOptions, partitionSelected } from '../core/selector-model'
import { selectorA11y } from '../core/selector-a11y'
import { OptionLines, optionLineAria } from './OptionLines'
import type {
  SelectorGroup,
  SelectorKind,
  SelectorLabels,
  SelectorOption,
  SelectorPresentation,
} from '../core/selector-types'

/** More rows than this and only the ones in view are mounted. */
export const SELECTOR_WINDOW_MIN_ROWS = 200
const OVERSCAN_ROWS = 8
const FALLBACK_ROW_PX = 36
const FALLBACK_VIEWPORT_PX = 288

export type SelectorCheck = boolean | 'mixed'

export type SelectorRow =
  | { readonly kind: 'header'; readonly key: string; readonly title: string }
  | {
      readonly kind: 'option'
      readonly key: string
      readonly option: SelectorOption
      readonly depth: number
      /** Multi only: the tick state; a parent with children is `mixed` when some are ticked. */
      readonly check: SelectorCheck
    }

function checkOf(option: SelectorOption, selected: ReadonlySet<string>): SelectorCheck {
  const kids = option.children
  if (kids === undefined || kids.length === 0) return selected.has(option.value)
  const ticked = kids.filter((k) => selected.has(k.value)).length
  if (ticked === 0) return false
  return ticked === kids.length ? true : 'mixed'
}

function optionRows(
  options: readonly SelectorOption[],
  selected: ReadonlySet<string>,
  keyPrefix: string,
): readonly SelectorRow[] {
  return options.flatMap((option): readonly SelectorRow[] => [
    {
      kind: 'option',
      key: `${keyPrefix}${option.value}`,
      option,
      depth: 0,
      check: checkOf(option, selected),
    },
    ...(option.children ?? []).map(
      (child): SelectorRow => ({
        kind: 'option',
        key: `${keyPrefix}${option.value}/${child.value}`,
        option: child,
        depth: 1,
        check: selected.has(child.value),
      }),
    ),
  ])
}

export interface BuildRowsInput {
  readonly options: readonly SelectorOption[] | undefined
  readonly groups: readonly SelectorGroup[] | undefined
  readonly query: string
  readonly selected: readonly string[]
  /** The selection as it was when the selector opened: ticked rows are listed first. */
  readonly pinned: readonly string[]
  /** The source filters on the server: no local filter. */
  readonly serverFiltered: boolean
  readonly pinSelected: boolean
}

/** Rows to draw: filtered, grouped, hierarchical; ticked rows first in a long flat list. */
export function buildSelectorRows(input: BuildRowsInput): readonly SelectorRow[] {
  const selected = new Set(input.selected)
  const narrow = (list: readonly SelectorOption[]): readonly SelectorOption[] =>
    input.serverFiltered ? list : filterSelectorOptions(list, input.query)
  if (input.groups !== undefined) {
    return input.groups.flatMap((group): readonly SelectorRow[] => {
      const kept = narrow(group.options)
      if (kept.length === 0) return []
      return [
        { kind: 'header', key: `g-${group.id}`, title: group.title },
        ...optionRows(kept, selected, `${group.id}:`),
      ]
    })
  }
  const flat = narrow(input.options ?? [])
  const hasTree = flat.some((o) => o.children !== undefined && o.children.length > 0)
  if (input.pinSelected && input.query.trim().length === 0 && !hasTree && input.pinned.length > 0) {
    const { selectedOptions, rest } = partitionSelected(flat, input.pinned)
    const known = new Set(flat.map((o) => o.value))
    return optionRows([...selectedOptions.filter((o) => known.has(o.value)), ...rest], selected, '')
  }
  return optionRows(flat, selected, '')
}

export interface SelectorListProps {
  readonly kind: Extract<SelectorKind, 'single' | 'multi' | 'menu'>
  readonly rows: readonly SelectorRow[]
  readonly selected: readonly string[]
  readonly presentation: SelectorPresentation
  readonly labels: SelectorLabels
  readonly listId: string
  readonly searchable: boolean
  readonly query: string
  readonly onQueryChange: (query: string) => void
  readonly activeIndex: number
  readonly onActiveChange: (index: number) => void
  /** A row was chosen (click, Enter, Space). */
  readonly onActivate: (option: SelectorOption) => void
  /** Tab leaves the control: the host closes the surface. */
  readonly onTab: () => void
  readonly state?: 'ready' | 'loading' | 'failed'
  readonly onRetry?: (() => void) | undefined
  readonly emptyMessage: string
  readonly renderOption?: ((option: SelectorOption) => ReactNode) | undefined
  readonly renderIcon?: ((iconId: string) => ReactNode) | undefined
  readonly ariaLabel: string
  /**
   * A text field outside the list keeps the keyboard focus (a combobox, as in
   * the tag input): the list takes no focus and handles no keys, the host
   * drives `activeIndex` and points `aria-activedescendant` at
   * `${listId}-${index}`.
   */
  readonly hostFocus?: boolean
  /** The second line of a row wraps, and stays readable on a disabled row. Default: one line. */
  readonly wrapDetail?: boolean
}

function CheckBox({ check }: { readonly check: SelectorCheck }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border',
        check === false ? 'border-border' : 'border-primary bg-primary text-primary-foreground',
      )}
    >
      {check === true && <Check className="h-3 w-3" />}
      {check === 'mixed' && <span className="h-0.5 w-2 rounded-full bg-primary-foreground" />}
    </span>
  )
}

export function SelectorList(props: SelectorListProps): JSX.Element {
  const { kind, rows, presentation, labels, listId, searchable, activeIndex } = props
  const roles = selectorA11y(kind)
  const compact = presentation === 'sheet'
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const typed = useRef<{ text: string; timer: ReturnType<typeof setTimeout> | null }>({
    text: '',
    timer: null,
  })
  const [scrollTop, setScrollTop] = useState(0)
  const [measured, setMeasured] = useState({ row: FALLBACK_ROW_PX, view: FALLBACK_VIEWPORT_PX })

  const entries = useMemo(
    () =>
      rows.map((r) => ({
        label: r.kind === 'option' ? r.option.label : '',
        disabled: r.kind === 'header' || r.option.disabled === true,
      })),
    [rows],
  )
  const windowed = rows.length > SELECTOR_WINDOW_MIN_ROWS
  const { onActiveChange } = props

  // Focus: the search box when there is one and the window is regular; otherwise the list.
  // A phone keeps the keyboard down until the operator asks for it.
  const hostFocus = props.hostFocus === true
  useEffect(() => {
    if (hostFocus) return
    if (searchable && !compact) searchRef.current?.focus()
    else if (!searchable) listRef.current?.focus()
  }, [searchable, compact, hostFocus])

  // Start on the ticked row, so the arrow keys continue from where the value is.
  const firstSelected = rows.findIndex(
    (r) => r.kind === 'option' && props.selected.includes(r.option.value),
  )
  useEffect(() => {
    if (kind === 'single' && !hostFocus) onActiveChange(firstSelected)
    // Only when the list mounts: the active row is the operator's after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(
    () => () => {
      if (typed.current.timer !== null) clearTimeout(typed.current.timer)
    },
    [],
  )

  useLayoutEffect(() => {
    const list = listRef.current
    if (list === null) return
    const first = list.querySelector<HTMLElement>('[data-row="option"]')
    const rowPx = first?.offsetHeight ?? 0
    const viewPx = list.clientHeight
    setMeasured({
      row: rowPx > 0 ? rowPx : FALLBACK_ROW_PX,
      view: viewPx > 0 ? viewPx : FALLBACK_VIEWPORT_PX,
    })
  }, [rows.length, compact])

  // Keep the active row in view (keyboard).
  useEffect(() => {
    const list = listRef.current
    if (list === null || activeIndex < 0) return
    if (windowed) {
      const top = activeIndex * measured.row
      if (top < list.scrollTop) list.scrollTop = top
      else if (top + measured.row > list.scrollTop + measured.view)
        list.scrollTop = top + measured.row - measured.view
      return
    }
    document
      .getElementById(`${listId}-${String(activeIndex)}`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex, windowed, measured, listId])

  const move = useCallback(
    (index: number): void => {
      if (index >= 0) onActiveChange(index)
    },
    [onActiveChange],
  )

  const activate = (index: number): void => {
    const row = rows[index]
    if (row?.kind === 'option' && row.option.disabled !== true) props.onActivate(row.option)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const fromSearch = e.target === searchRef.current
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        move(nextEnabled(entries, activeIndex, 1))
        return
      case 'ArrowUp':
        e.preventDefault()
        move(activeIndex < 0 ? lastEnabled(entries) : nextEnabled(entries, activeIndex, -1))
        return
      case 'Home':
        if (fromSearch) return
        e.preventDefault()
        move(firstEnabled(entries))
        return
      case 'End':
        if (fromSearch) return
        e.preventDefault()
        move(lastEnabled(entries))
        return
      case 'Enter':
        if (activeIndex >= 0) {
          e.preventDefault()
          activate(activeIndex)
        }
        return
      case ' ':
        if (fromSearch) return
        e.preventDefault()
        if (activeIndex >= 0) activate(activeIndex)
        return
      case 'Tab':
        props.onTab()
        return
      default:
    }
    if (fromSearch || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return
    // Type-ahead over the labels, for a list with no search box.
    const state = typed.current
    if (state.timer !== null) clearTimeout(state.timer)
    state.text += e.key
    state.timer = setTimeout(() => {
      state.text = ''
    }, TYPE_AHEAD_RESET_MS)
    move(findByPrefix(entries, state.text, Math.max(activeIndex, 0)))
  }

  const activeId = activeIndex >= 0 ? `${listId}-${String(activeIndex)}` : undefined

  const rowClass = compact ? 'min-h-11 px-4 py-3' : 'min-h-9 px-2 py-1'

  const renderRow = (row: SelectorRow, index: number): JSX.Element => {
    if (row.kind === 'header') {
      return (
        <div
          key={row.key}
          role="presentation"
          className="px-2 pt-2 pb-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle"
        >
          {row.title}
        </div>
      )
    }
    const { option } = row
    const isMulti = kind === 'multi'
    const isSelected = kind === 'single' && props.selected.includes(option.value)
    const parent = option.children !== undefined && option.children.length > 0
    const rowId = `${listId}-${String(index)}`
    const wrapped = props.wrapDetail === true && option.detail !== undefined && !windowed
    return (
      <div
        key={row.key}
        id={rowId}
        data-row="option"
        data-value={option.value}
        role={roles.optionRole}
        {...(kind === 'menu' ? {} : { 'aria-selected': isMulti ? row.check === true : isSelected })}
        {...(isMulti && parent ? { 'aria-checked': row.check } : {})}
        aria-disabled={option.disabled === true ? true : undefined}
        {...(wrapped ? optionLineAria(rowId, option.detail) : {})}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => option.disabled !== true && onActiveChange(index)}
        onClick={() => activate(index)}
        className={cn(
          'flex w-full items-center gap-2 rounded-md text-left text-body',
          rowClass,
          row.depth > 0 && (compact ? 'pl-8' : 'pl-6'),
          option.disabled === true
            ? cn('cursor-not-allowed text-foreground-disabled', !wrapped && 'opacity-50')
            : cn(
                'cursor-pointer',
                option.tone === 'danger' ? 'text-danger' : 'text-foreground',
                index === activeIndex && 'bg-surface-hover',
              ),
          isSelected && 'font-medium text-primary-text',
        )}
      >
        {isMulti && <CheckBox check={row.check} />}
        {option.iconId !== undefined && props.renderIcon?.(option.iconId)}
        {wrapped ? (
          <OptionLines id={rowId} label={option.label} detail={option.detail} />
        ) : (
          <span className="min-w-0 flex-1">
            {props.renderOption !== undefined ? (
              props.renderOption(option)
            ) : (
              <>
                <span className="block truncate">{option.label}</span>
                {option.detail !== undefined && !windowed && (
                  <span className="block truncate text-label text-foreground-muted">
                    {option.detail}
                  </span>
                )}
              </>
            )}
          </span>
        )}
        {option.count !== undefined && (
          <span className="shrink-0 tabular-nums text-label text-foreground-muted">
            {option.count}
          </span>
        )}
        {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
      </div>
    )
  }

  let body: ReactNode
  if (props.state === 'loading') {
    body = (
      <div
        data-testid="selector-loading"
        aria-busy="true"
        aria-label={labels.loading}
        className="flex flex-col gap-2 p-2"
      >
        <Skeleton className="h-5" />
        <Skeleton className="h-5" />
        <Skeleton className="h-5" />
      </div>
    )
  } else if (props.state === 'failed') {
    body = (
      <div role="alert" className="flex flex-col items-start gap-2 p-2 text-body text-danger">
        <span>{labels.failed}</span>
        {props.onRetry !== undefined && (
          <Button type="button" variant="outline" size="sm" onClick={props.onRetry}>
            {labels.retry}
          </Button>
        )}
      </div>
    )
  } else if (rows.length === 0) {
    body = (
      <div className="p-2 text-body text-foreground-muted">
        {props.query.trim().length > 0 ? labels.noMatches : props.emptyMessage}
      </div>
    )
  } else if (windowed) {
    const from = Math.max(0, Math.floor(scrollTop / measured.row) - OVERSCAN_ROWS)
    const to = Math.min(
      rows.length,
      Math.ceil((scrollTop + measured.view) / measured.row) + OVERSCAN_ROWS,
    )
    body = (
      <>
        {/* ui-check-ok: the spacers stand in for the unmounted rows; their height is geometry, as in the icon picker */}
        <div aria-hidden="true" style={{ height: from * measured.row }} />
        {rows.slice(from, to).map((row, i) => renderRow(row, from + i))}
        {/* ui-check-ok: same spacer, below the window */}
        <div aria-hidden="true" style={{ height: (rows.length - to) * measured.row }} />
      </>
    )
  } else {
    body = rows.map((row, i) => renderRow(row, i))
  }

  const isList = (props.state === undefined || props.state === 'ready') && rows.length > 0
  const scrollClass = cn(
    'overflow-y-auto overscroll-contain',
    compact ? (windowed ? 'h-[50dvh]' : 'max-h-[50dvh]') : windowed ? 'h-72' : 'max-h-72',
  )

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {searchable && (
        <input
          ref={searchRef}
          type="text"
          data-testid="selector-search"
          value={props.query}
          onChange={(e) => props.onQueryChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={labels.searchPlaceholder}
          aria-label={labels.searchPlaceholder}
          aria-controls={isList ? listId : undefined}
          aria-activedescendant={activeId}
          autoComplete="off"
          className={cn(
            'w-full rounded-md border border-border-subtle bg-surface px-2 py-1 text-foreground placeholder:text-foreground-subtle focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
            compact ? 'text-title' : 'text-body',
          )}
        />
      )}
      {isList ? (
        <div
          ref={listRef}
          id={listId}
          role={roles.popupRole}
          aria-label={props.ariaLabel}
          aria-multiselectable={roles.multiselectable ? true : undefined}
          aria-activedescendant={searchable ? undefined : activeId}
          tabIndex={searchable || hostFocus ? -1 : 0}
          onKeyDown={searchable || hostFocus ? undefined : onKeyDown}
          onScroll={windowed ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
          className={cn(scrollClass, 'focus-visible:outline-none')}
        >
          {body}
        </div>
      ) : (
        <div ref={listRef} className={scrollClass}>
          {body}
        </div>
      )}
    </div>
  )
}
