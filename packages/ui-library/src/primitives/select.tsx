import {
  type ButtonHTMLAttributes,
  type ForwardRefExoticComponent,
  type KeyboardEvent,
  type ReactNode,
  type RefAttributes,
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../lib/cn'
import { useSelectorPresentation } from '../hooks/use-selector-presentation'
import { isSearchable } from '../selector/core/selector-model'
import type { SelectorOption } from '../selector/core/selector-types'
import { SelectorList, buildSelectorRows, type SelectorRow } from '../selector/web/SelectorList'
import { OptionLines, optionLineAria } from '../selector/web/OptionLines'
import { useSelectorLabels } from '../selector/web/use-selector-labels'
import { AnchoredSheet } from './anchored-sheet'
import {
  computeListboxCoords,
  isScrollInside,
  listboxAnchorStyle,
  type ListboxCoords,
} from '../lib/listbox-position'
import { findByPrefix, nextEnabled, parseSelectEntries, type SelectEntry } from './select-model'
import { TopLayerPortal } from './top-layer-portal'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  /** A second line under the label: what the option does or, when it is disabled, why. It wraps. */
  detail?: string
}

/** What a `Select` reports: the shape of the native event that callers read (`e.target.value`). */
export interface SelectChangeTarget {
  readonly value: string
  readonly name: string
}

export interface SelectChangeEvent {
  readonly target: SelectChangeTarget
  readonly currentTarget: SelectChangeTarget
  /** No-ops: the change is reported once, to this handler, and never bubbles (kept so a handler written for the native event still compiles). */
  stopPropagation(): void
  preventDefault(): void
}

type SelectButtonAttributes = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onChange' | 'value' | 'defaultValue' | 'children' | 'type' | 'role' | 'name'
>

export interface SelectProps extends SelectButtonAttributes {
  /** The choices. Omit it and pass `<option>` / `<optgroup>` children for a grouped or computed list. */
  options?: SelectOption[]
  /** `<option>` / `<optgroup>` children, read once per render into the dropdown list. */
  children?: ReactNode
  value?: string | number
  defaultValue?: string | number
  onChange?: (event: SelectChangeEvent) => void
  /** Submitted with a surrounding `<form>` through a hidden input. */
  name?: string
  required?: boolean
  /** Shown while the value matches no row. */
  placeholder?: string
  /** Classes of the wrapper that carries the chevron (default `relative w-full`). */
  wrapperClassName?: string
  /**
   * No field chrome: no border, a transparent background and no chevron. For a
   * dropdown that sits inside a control that already draws the box (a panel
   * row, a compact inline control) — a second border there reads as a field
   * inside a field.
   */
  bare?: boolean
}

/**
 * The sheet's rows from the flattened entries: `<optgroup>` runs keep their
 * header, ungrouped runs have none, and a typed query filters every run.
 */
function sheetRowsFirstEnabled(rows: readonly SelectorRow[]): number {
  return rows.findIndex((r) => r.kind === 'option' && r.option.disabled !== true)
}

function buildSheetRows(
  entries: readonly SelectEntry[],
  query: string,
  current: string | undefined,
): readonly SelectorRow[] {
  const runs: { group: string | null; options: SelectorOption[] }[] = []
  for (const entry of entries) {
    const last = runs[runs.length - 1]
    const option: SelectorOption = {
      value: entry.value,
      label: entry.label,
      ...(entry.disabled ? { disabled: true } : {}),
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
    }
    if (last !== undefined && last.group === entry.group) last.options.push(option)
    else runs.push({ group: entry.group, options: [option] })
  }
  const selected = current === undefined ? [] : [current]
  return runs.flatMap((run, i) =>
    buildSelectorRows({
      options: run.group === null ? run.options : undefined,
      groups:
        run.group === null
          ? undefined
          : [{ id: `g${String(i)}`, title: run.group, options: run.options }],
      query,
      selected,
      pinned: [],
      serverFiltered: false,
      pinSelected: false,
    }),
  )
}

const LISTBOX_MIN_WIDTH_PX = 160
const TYPE_AHEAD_RESET_MS = 700

/**
 * The common dropdown. It renders OUR list (a token-styled listbox in the top
 * layer), never the browser's native popup, and keeps the `<select>` calling
 * convention: `value` / `defaultValue`, `onChange` with `e.target.value`,
 * `options` or `<option>` / `<optgroup>` children, `name` (a hidden input),
 * `disabled`, `bare`.
 *
 * The trigger is a `combobox` button with `aria-haspopup="listbox"`; the list
 * is driven from the trigger (`aria-activedescendant`), so focus never leaves
 * it: arrows / Home / End move, Enter or Space pick, Escape closes (and is
 * swallowed, so a surrounding dialog stays open), letters type-ahead.
 *
 * `disabled:` classes belong HERE and not on each call site: a disabled
 * dropdown that looks live is the "language selector does not open" report of
 * 2026-08-15. Guarded by `disabled-affordance.test.tsx`.
 */
export const Select: ForwardRefExoticComponent<SelectProps & RefAttributes<HTMLButtonElement>> =
  forwardRef<HTMLButtonElement, SelectProps>(
    (
      {
        className,
        options,
        wrapperClassName,
        disabled,
        bare = false,
        children,
        value,
        defaultValue,
        onChange,
        name,
        required,
        placeholder,
        onKeyDown,
        onClick,
        ...props
      },
      ref,
    ) => {
      const entries: SelectEntry[] = useMemo(
        () => parseSelectEntries(options, children),
        [options, children],
      )
      const controlled = value !== undefined
      const [inner, setInner] = useState<string | undefined>(
        defaultValue === undefined ? undefined : String(defaultValue),
      )
      // Uncontrolled and untouched: like a native select, the first enabled row.
      const current: string | undefined = controlled
        ? String(value)
        : (inner ?? entries.find((e) => !e.disabled)?.value)
      const selectedIndex = entries.findIndex((e) => e.value === current)
      const selected = selectedIndex >= 0 ? entries[selectedIndex] : undefined

      // One rule for every overlay: a compact window opens the list as a bottom sheet.
      const sheet = useSelectorPresentation() === 'sheet'
      const [open, setOpen] = useState(false)
      const [highlight, setHighlight] = useState(-1)
      const [query, setQuery] = useState('')
      const [coords, setCoords] = useState<ListboxCoords | null>(null)
      const triggerRef = useRef<HTMLButtonElement | null>(null)
      const listRef = useRef<HTMLDivElement | null>(null)
      const typed = useRef<{ text: string; at: number }>({ text: '', at: 0 })
      const listId = useId()
      const setTrigger = useCallback(
        (node: HTMLButtonElement | null): void => {
          triggerRef.current = node
          if (typeof ref === 'function') ref(node)
          else if (ref !== null) ref.current = node
        },
        [ref],
      )

      const labels = useSelectorLabels()
      const isDisabled = disabled === true
      const sheetTitle = props['aria-label'] ?? props.title ?? placeholder
      const searchable = isSearchable(entries.length, undefined, {})
      const sheetRows: readonly SelectorRow[] =
        sheet && open ? buildSheetRows(entries, query, current) : []

      const openList = useCallback((): void => {
        if (isDisabled || entries.length === 0) return
        if (sheet) {
          // On a sheet `highlight` indexes the sheet's rows (group headers included).
          const rows = buildSheetRows(entries, '', current)
          const at = rows.findIndex((r) => r.kind === 'option' && r.option.value === current)
          setHighlight(at >= 0 ? at : sheetRowsFirstEnabled(rows))
        } else {
          setHighlight(selectedIndex >= 0 ? selectedIndex : nextEnabled(entries, -1, 1))
        }
        setOpen(true)
      }, [isDisabled, entries, selectedIndex, sheet, current])

      const closeList = useCallback((): void => {
        setOpen(false)
        setQuery('')
      }, [])

      const choose = (index: number): void => {
        const entry = entries[index]
        if (entry === undefined || entry.disabled) return
        closeList()
        triggerRef.current?.focus()
        if (entry.value === current) return
        if (!controlled) setInner(entry.value)
        const target: SelectChangeTarget = {
          value: entry.value,
          name: name ?? '',
        }
        onChange?.({
          target,
          currentTarget: target,
          stopPropagation: () => {},
          preventDefault: () => {},
        })
      }

      const twoLineRows = entries.some((entry) => entry.detail !== undefined)
      useLayoutEffect(() => {
        if (!open || sheet) {
          setCoords(null)
          return
        }
        const update = (): void => {
          const trigger = triggerRef.current
          if (trigger !== null) {
            setCoords(
              computeListboxCoords(trigger, { minWidth: LISTBOX_MIN_WIDTH_PX, twoLineRows }),
            )
          }
        }
        update()
        window.addEventListener('resize', update)
        const onScroll = (event: Event): void => {
          if (!isScrollInside(event, listRef.current)) update()
        }
        window.addEventListener('scroll', onScroll, true)
        return () => {
          window.removeEventListener('resize', update)
          window.removeEventListener('scroll', onScroll, true)
        }
      }, [open, sheet, twoLineRows])

      useEffect(() => {
        if (!open || sheet) return
        const onPointer = (e: MouseEvent): void => {
          const t = e.target
          if (!(t instanceof Node)) return
          if (listRef.current?.contains(t) || triggerRef.current?.contains(t)) return
          closeList()
        }
        document.addEventListener('mousedown', onPointer)
        return () => document.removeEventListener('mousedown', onPointer)
      }, [open, sheet, closeList])

      // A disabled-while-open select closes; keep the highlighted row visible.
      useEffect(() => {
        if (isDisabled) closeList()
      }, [isDisabled, closeList])
      // Keyed on whether the list is PLACED, not on its coordinates: a
      // re-anchor (an ancestor scrolled) must not drag the operator's own
      // scroll position back to the highlighted row.
      const placed = coords !== null
      useEffect(() => {
        if (!open || !placed || highlight < 0) return
        listRef.current?.querySelector(`[data-index="${highlight}"]`)?.scrollIntoView?.({
          block: 'nearest',
        })
      }, [open, highlight, placed])

      const typeAhead = (key: string): void => {
        const now = Date.now()
        const prior = now - typed.current.at > TYPE_AHEAD_RESET_MS ? '' : typed.current.text
        const text = prior + key
        typed.current = { text, at: now }
        const idx = findByPrefix(entries, text, open ? highlight : selectedIndex)
        if (idx < 0) return
        if (open) setHighlight(idx)
        else choose(idx)
      }

      // A hardware keyboard on a sheet: the trigger keeps focus, so its arrows
      // drive the same `highlight` the sheet draws and Enter commits that row.
      const handleSheetKey = (e: KeyboardEvent<HTMLButtonElement>): boolean => {
        const keyed = sheetRows.map((r) => ({
          label: r.kind === 'option' ? r.option.label : '',
          disabled: r.kind === 'header' || r.option.disabled === true,
        }))
        const k = e.key
        if (k === 'ArrowDown' || k === 'ArrowUp') {
          e.preventDefault()
          const next = nextEnabled(keyed, highlight, k === 'ArrowDown' ? 1 : -1)
          if (next >= 0) setHighlight(next)
          return true
        }
        if (k === 'Enter' || k === ' ') {
          const row = sheetRows[highlight]
          if (row?.kind !== 'option') return false
          e.preventDefault()
          const index = entries.findIndex((en) => en.value === row.option.value)
          if (index >= 0) choose(index)
          return true
        }
        return false
      }

      const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
        onKeyDown?.(e)
        if (e.defaultPrevented || isDisabled) return
        const k = e.key
        if (!open) {
          if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
            e.preventDefault()
            openList()
          } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            typeAhead(k)
          }
          return
        }
        if (sheet && handleSheetKey(e)) return
        if (k === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          closeList()
        } else if (k === 'Tab') {
          closeList()
        } else if (k === 'ArrowDown') {
          e.preventDefault()
          setHighlight((h) => nextEnabled(entries, h, 1))
        } else if (k === 'ArrowUp') {
          e.preventDefault()
          setHighlight((h) => nextEnabled(entries, h, -1))
        } else if (k === 'Home') {
          e.preventDefault()
          setHighlight(nextEnabled(entries, -1, 1))
        } else if (k === 'End') {
          e.preventDefault()
          setHighlight(nextEnabled(entries, 0, -1))
        } else if (k === 'Enter' || k === ' ') {
          e.preventDefault()
          if (highlight >= 0) choose(highlight)
          else closeList()
        } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          typeAhead(k)
        }
      }

      const label = selected?.label ?? placeholder ?? ''
      const showMuted = selected === undefined || selected.value === ''
      const activeId = open && !sheet && highlight >= 0 ? `${listId}-${highlight}` : undefined

      const rows: ReactNode[] = []
      let lastGroup: string | null = null
      entries.forEach((entry, index) => {
        if (entry.group !== null && entry.group !== lastGroup) {
          rows.push(
            <div
              key={`g-${entry.group}-${index}`}
              role="presentation"
              className="px-2.5 pt-1.5 pb-0.5 text-caption font-medium uppercase tracking-wide text-foreground-subtle"
            >
              {entry.group}
            </div>,
          )
        }
        lastGroup = entry.group
        const isSelected = index === selectedIndex
        rows.push(
          <div
            key={`o-${entry.value}-${index}`}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={isSelected}
            aria-disabled={entry.disabled || undefined}
            {...optionLineAria(`${listId}-${index}`, entry.detail)}
            data-index={index}
            data-value={entry.value}
            className={cn(
              'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs',
              entry.group !== null && 'pl-4',
              entry.disabled
                ? 'cursor-not-allowed text-foreground-disabled'
                : 'cursor-pointer text-foreground',
              !entry.disabled && index === highlight && 'bg-surface-hover',
              isSelected && 'font-medium text-primary-text',
            )}
            onMouseEnter={() => !entry.disabled && setHighlight(index)}
            onClick={() => choose(index)}
          >
            <OptionLines id={`${listId}-${index}`} label={entry.label} detail={entry.detail} />
            {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
          </div>,
        )
      })

      return (
        <div className={cn(bare ? 'relative min-w-0' : 'relative w-full', wrapperClassName)}>
          <button
            {...props}
            ref={setTrigger}
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={activeId}
            aria-required={required === true ? true : undefined}
            value={current ?? ''}
            disabled={isDisabled}
            onKeyDown={handleKeyDown}
            onClick={(e) => {
              onClick?.(e)
              if (e.defaultPrevented) return
              if (open) closeList()
              else openList()
            }}
            className={cn(
              'flex items-center text-left text-xs focus:outline-none',
              bare
                ? 'w-full gap-1'
                : 'h-7 w-full px-2.5 border border-border-strong rounded-md pr-7 focus-visible:ring-1 focus-visible:ring-primary',
              'disabled:opacity-50 disabled:cursor-not-allowed',
              className,
              // Last, so twMerge keeps them: a caller-supplied bg-* must never leave it transparent.
              bare ? 'bg-transparent text-foreground' : 'bg-surface text-foreground',
            )}
          >
            <span className={cn('min-w-0 flex-1 truncate', showMuted && 'text-foreground-muted')}>
              {label}
            </span>
          </button>
          {name !== undefined && <input type="hidden" name={name} value={current ?? ''} />}
          {/* The chevron travels with the field: an arrow at full strength over a
            dimmed control reads as "this one is still clickable". */}
          {!bare && (
            <div
              className={cn(
                'absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none text-foreground-muted',
                isDisabled ? 'opacity-50' : '',
              )}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </div>
          )}
          {open && sheet && typeof document !== 'undefined' && (
            <AnchoredSheet anchor={triggerRef} onClose={closeList} title={sheetTitle}>
              <SelectorList
                kind="single"
                rows={sheetRows}
                selected={current === undefined ? [] : [current]}
                presentation="sheet"
                labels={labels}
                listId={listId}
                wrapDetail
                searchable={searchable}
                query={query}
                onQueryChange={(q) => {
                  setQuery(q)
                  setHighlight(sheetRowsFirstEnabled(buildSheetRows(entries, q, current)))
                }}
                activeIndex={highlight}
                onActiveChange={setHighlight}
                onActivate={(option) => {
                  const index = entries.findIndex((e) => e.value === option.value)
                  if (index >= 0) choose(index)
                }}
                onTab={closeList}
                emptyMessage=""
                ariaLabel={sheetTitle ?? ''}
              />
            </AnchoredSheet>
          )}
          {open && !sheet && coords !== null && typeof document !== 'undefined' && (
            <TopLayerPortal
              anchor={triggerRef}
              surfaceRef={listRef}
              id={listId}
              role="listbox"
              // ui-check-ok: computed viewport geometry of the floating list
              style={{
                position: 'fixed',
                ...listboxAnchorStyle(coords),
                width: coords.width,
                maxHeight: coords.maxHeight,
                zIndex: 9999,
              }}
              className="overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-lg"
              onMouseDown={(e) => {
                // Keep focus on the trigger.
                e.preventDefault()
              }}
              // React bubbles through a portal: a click on a row must not reach the
              // card / row the select sits in (which would navigate or toggle).
              onClick={(e) => e.stopPropagation()}
            >
              {rows}
            </TopLayerPortal>
          )}
        </div>
      )
    },
  )

Select.displayName = 'Select'
