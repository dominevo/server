import { ChevronDown, MoreHorizontal } from 'lucide-react'
import { type JSX, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useSelectorPresentation } from '../../hooks/use-selector-presentation'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { selectorA11y } from '../core/selector-a11y'
import {
  isSearchable,
  selectorHeaderAction,
  selectorSummary,
  shouldRenderSelector,
  toggleSelectorValue,
} from '../core/selector-model'
import type {
  SelectorEmptyMeans,
  SelectorGroup,
  SelectorLabels,
  SelectorOption,
} from '../core/selector-types'
import { useSelector } from '../core/use-selector'
import { SelectorDate } from './SelectorDate'
import { buildSelectorRows, SelectorList } from './SelectorList'
import { SelectorSurface } from './SelectorSurface'
import { DEFAULT_SELECTOR_DATE_LABELS, type SelectorDateLabels } from './selector-labels'
import { useSelectorLabels } from './use-selector-labels'

/** Width of the popover, to flip it to the trigger's right edge when it would leave the window. */
const POPOVER_WIDTH_PX = 288

export type SelectorTrigger = 'field' | 'chip' | 'row' | 'icon' | 'button' | 'none'

interface SelectorBaseProps {
  /** Title of the sheet, accessible name of the popover. */
  readonly label: string
  readonly options?: readonly SelectorOption[]
  readonly groups?: readonly SelectorGroup[]
  /** An unanswered source is not an empty one. */
  readonly state?: 'ready' | 'loading' | 'failed'
  readonly onRetry?: () => void
  readonly searchable?: boolean | 'auto'
  /** The source searches on the server: the list is not filtered here. */
  readonly onSearchChange?: (query: string) => void
  readonly trigger?: SelectorTrigger
  /** Controlled open state, for `trigger="none"`. */
  readonly open?: boolean
  readonly onOpenChange?: (open: boolean) => void
  readonly disabled?: boolean
  readonly renderOption?: (option: SelectorOption) => ReactNode
  /** An icon is data: the host maps the id. */
  readonly renderIcon?: (iconId: string) => ReactNode
  readonly footer?: ReactNode
  /** A glyph before the trigger's text (chip, field, row and button triggers). */
  readonly triggerIcon?: ReactNode
  /** The trigger's text when it is not the label (a `menu` opened by a button: "Add step"). */
  readonly triggerText?: string
  /** Replaces the trigger text of a multi selector (a count the host words itself). */
  readonly summary?: string
  readonly testId?: string
  readonly placeholder?: string
  readonly emptyMessage?: string
  readonly labels?: Partial<SelectorLabels>
  readonly dateLabels?: Partial<SelectorDateLabels>
  /** BCP 47 tag for month and weekday names; default the browser's. */
  readonly locale?: string
  readonly className?: string
  /** Classes merged onto the trigger itself (a touch-target height: `h-11 sm:h-8`). Never a colour. */
  readonly triggerClassName?: string
}

export type SelectorProps =
  | (SelectorBaseProps & {
      readonly kind: 'single'
      readonly value: string | null
      /** `''` when `allowNone` clears the choice. */
      readonly onChange: (value: string) => void
      readonly allowNone?: boolean
    })
  | (SelectorBaseProps & {
      readonly kind: 'multi'
      readonly value: readonly string[]
      readonly onChange: (value: readonly string[]) => void
      readonly emptyMeans: SelectorEmptyMeans
      readonly maxItems?: number
    })
  | (SelectorBaseProps & {
      readonly kind: 'menu'
      readonly onAction: (value: string) => void
    })
  | (SelectorBaseProps & {
      readonly kind: 'date' | 'datetime'
      readonly value: number | null
      readonly onChange: (epochMs: number | null) => void
      readonly allowAll?: boolean
      readonly minMs?: number
      readonly maxMs?: number
    })

function leaves(options: readonly SelectorOption[]): readonly SelectorOption[] {
  return options.flatMap((o) =>
    o.children !== undefined && o.children.length > 0 ? o.children : [o],
  )
}

function findLabel(options: readonly SelectorOption[], value: string): string | undefined {
  return leaves(options).find((o) => o.value === value)?.label
}

const TRIGGER_BASE =
  'inline-flex items-center gap-1.5 text-left text-body text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50'

function triggerClass(
  trigger: SelectorTrigger,
  active: boolean,
  extra: string | undefined,
): string {
  switch (trigger) {
    case 'field':
      return cn(
        TRIGGER_BASE,
        'h-8 w-full justify-between rounded-md border border-border-strong bg-surface px-2.5',
        extra,
      )
    case 'chip':
      return cn(
        TRIGGER_BASE,
        'h-8 rounded-full border px-3',
        active
          ? 'border-primary bg-primary/10 text-primary-text'
          : 'border-border bg-surface hover:bg-surface-hover',
        extra,
      )
    case 'row':
      return cn(
        TRIGGER_BASE,
        'min-h-9 w-full justify-between rounded-md px-2 hover:bg-surface-hover',
        extra,
      )
    case 'button':
      return cn(
        'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-transparent px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-50',
        extra,
      )
    case 'icon':
      return cn(
        TRIGGER_BASE,
        'rounded-md p-1.5 text-foreground-muted hover:bg-surface-hover',
        extra,
      )
    case 'none':
      return 'sr-only'
  }
}

/**
 * The one control that picks a value: single, multi, menu, date, datetime.
 * Compact windows open a bottom sheet, regular ones a popover anchored to the
 * trigger (`selectorPresentation`); the behaviour is the shared core's.
 */
export function Selector(props: SelectorProps): JSX.Element | null {
  const { kind } = props
  const presentation = useSelectorPresentation()
  const controller = useSelector()
  const open = props.open ?? controller.open
  const uiText = useUiText()
  const baseLabels = useSelectorLabels()
  const labels = useMemo(() => ({ ...baseLabels, ...props.labels }), [baseLabels, props.labels])
  const dateLabels = useMemo(
    () => ({
      allDates: uiText('uiLibrary.selector.allDates', DEFAULT_SELECTOR_DATE_LABELS.allDates),
      back: uiText('uiLibrary.selector.back', DEFAULT_SELECTOR_DATE_LABELS.back),
      previous: uiText('uiLibrary.selector.previous', DEFAULT_SELECTOR_DATE_LABELS.previous),
      next: uiText('uiLibrary.selector.next', DEFAULT_SELECTOR_DATE_LABELS.next),
      hour: uiText('uiLibrary.selector.hour', DEFAULT_SELECTOR_DATE_LABELS.hour),
      minute: uiText('uiLibrary.selector.minute', DEFAULT_SELECTOR_DATE_LABELS.minute),
      typeDate: uiText('uiLibrary.selector.typeDate', DEFAULT_SELECTOR_DATE_LABELS.typeDate),
      typeDateTime: uiText(
        'uiLibrary.selector.typeDateTime',
        DEFAULT_SELECTOR_DATE_LABELS.typeDateTime,
      ),
      ...props.dateLabels,
    }),
    [props.dateLabels, uiText],
  )
  const listId = useId()
  const wrapRef = useRef<HTMLDivElement>(null)
  const [align, setAlign] = useState<'start' | 'end'>('start')
  const trigger = props.trigger ?? (kind === 'menu' ? 'icon' : kind === 'single' ? 'field' : 'chip')

  const isList = kind === 'single' || kind === 'multi' || kind === 'menu'
  const options = isList ? (props.options ?? []) : []
  const groups = isList ? props.groups : undefined
  const selected: readonly string[] =
    kind === 'multi' ? props.value : kind === 'single' && props.value !== null ? [props.value] : []

  // The selection as it was when the selector opened: ticked rows are listed first and stay put.
  const [pinned, setPinned] = useState<readonly string[]>(selected)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setPinned(selected)
  }

  const allOptions = groups !== undefined ? groups.flatMap((g) => g.options) : options
  const optionCount = leaves(allOptions).length
  const searchable =
    isList && kind !== 'menu'
      ? isSearchable(optionCount, props.searchable, {
          asyncSource: props.onSearchChange !== undefined,
        })
      : false

  const { closeSelector, openSelector } = controller
  const { onOpenChange } = props
  const setOpen = (next: boolean): void => {
    if (next) {
      const rect = wrapRef.current?.getBoundingClientRect()
      setAlign(
        rect !== undefined && rect.left + POPOVER_WIDTH_PX > window.innerWidth ? 'end' : 'start',
      )
      openSelector()
    } else {
      closeSelector()
    }
    onOpenChange?.(next)
  }
  useEffect(() => {
    if (!open) closeSelector()
  }, [open, closeSelector])

  const rows = useMemo(
    () =>
      isList
        ? buildSelectorRows({
            options,
            groups,
            query: controller.query,
            selected,
            pinned,
            serverFiltered: props.onSearchChange !== undefined,
            pinSelected: kind !== 'menu' && searchable,
          })
        : [],
    // `options` / `selected` are rebuilt per render by callers; the rows follow their content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isList,
      props.options,
      groups,
      controller.query,
      selected.join('\u0000'),
      pinned,
      searchable,
      kind,
    ],
  )

  if (
    (kind === 'single' || kind === 'multi' || kind === 'menu') &&
    (props.state ?? 'ready') === 'ready'
  ) {
    if (!shouldRenderSelector(optionCount)) return null
  }

  const roles = selectorA11y(kind)

  const activate = (option: SelectorOption): void => {
    if (props.kind === 'single') {
      props.onChange(option.value)
      setOpen(false)
    } else if (props.kind === 'menu') {
      props.onAction(option.value)
      setOpen(false)
    } else if (props.kind === 'multi') {
      const kids = option.children
      if (kids !== undefined && kids.length > 0) {
        const enabled = kids.filter((k) => k.disabled !== true).map((k) => k.value)
        const allTicked = enabled.every((v) => props.value.includes(v))
        const next = allTicked
          ? props.value.filter((v) => !enabled.includes(v))
          : enabled.reduce<readonly string[]>(
              (acc, v) => (acc.includes(v) ? acc : toggleSelectorValue(acc, v, props.maxItems)),
              props.value,
            )
        props.onChange(next)
      } else {
        props.onChange(toggleSelectorValue(props.value, option.value, props.maxItems))
      }
    }
  }

  // Trigger content.
  let triggerText: string = props.triggerText ?? props.label
  let active = false
  if (props.kind === 'single') {
    const current = props.value !== null ? findLabel(allOptions, props.value) : undefined
    triggerText = current ?? props.placeholder ?? props.label
    active = current !== undefined && trigger === 'chip'
  } else if (props.kind === 'multi') {
    triggerText = props.summary ?? selectorSummary(props.label, props.value.length)
    active = props.value.length > 0
  } else if (props.kind === 'date' || props.kind === 'datetime') {
    active = props.value !== null
    triggerText =
      props.value !== null
        ? new Intl.DateTimeFormat(props.locale, {
            dateStyle: 'medium',
            ...(props.kind === 'datetime' ? { timeStyle: 'short' } : {}),
          }).format(new Date(props.value))
        : (props.placeholder ?? (props.allowAll === true ? dateLabels.allDates : props.label))
  }
  const muted = props.kind === 'single' && props.value === null && trigger === 'field'

  const triggerNode: ReactNode =
    trigger === 'icon' ? (
      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
    ) : trigger === 'none' ? null : (
      <>
        {props.triggerIcon}
        <span className={cn('min-w-0 flex-1 truncate', muted && 'text-foreground-muted')}>
          {triggerText}
        </span>
        {trigger !== 'chip' && trigger !== 'button' && (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-foreground-muted" />
        )}
      </>
    )

  const headerSpec =
    props.kind === 'multi' ? selectorHeaderAction(props.emptyMeans, props.value.length) : null
  const headerAction: ReactNode =
    headerSpec !== null && props.kind === 'multi' ? (
      <Button
        variant="unstyled"
        type="button"
        data-testid="selector-header-action"
        data-kind={headerSpec.kind}
        {...(headerSpec.kind === 'all' ? { 'aria-pressed': headerSpec.pressed } : {})}
        onClick={() => props.onChange([])}
        className={cn(
          'rounded-md px-2 py-1 text-label hover:bg-surface-hover',
          headerSpec.kind === 'all' && headerSpec.pressed
            ? 'font-medium text-primary-text'
            : 'text-foreground-muted',
        )}
      >
        {headerSpec.kind === 'all' ? labels.all : labels.clear}
      </Button>
    ) : undefined

  const withNone =
    props.kind === 'single' && props.allowNone === true && props.value !== null && rows.length > 0

  let body: ReactNode
  if (props.kind === 'date' || props.kind === 'datetime') {
    body = (
      <SelectorDate
        kind={props.kind}
        value={props.value}
        onChange={props.onChange}
        onDone={() => setOpen(false)}
        allowAll={props.allowAll === true}
        locale={props.locale}
        presentation={presentation}
        labels={dateLabels}
        doneLabel={labels.done}
        label={props.label}
        {...(props.minMs !== undefined ? { minMs: props.minMs } : {})}
        {...(props.maxMs !== undefined ? { maxMs: props.maxMs } : {})}
      />
    )
  } else {
    body = (
      <>
        {withNone && props.kind === 'single' && (
          <Button
            variant="unstyled"
            type="button"
            onClick={() => {
              props.onChange('')
              setOpen(false)
            }}
            className="w-full rounded-md px-2 py-1 text-left text-body text-foreground-muted hover:bg-surface-hover"
          >
            {labels.clear}
          </Button>
        )}
        <SelectorList
          kind={props.kind}
          rows={rows}
          selected={selected}
          presentation={presentation}
          labels={labels}
          listId={listId}
          searchable={searchable}
          query={controller.query}
          onQueryChange={(q) => {
            controller.setQuery(q)
            props.onSearchChange?.(q)
          }}
          activeIndex={controller.activeIndex}
          onActiveChange={controller.setActiveIndex}
          onActivate={activate}
          onTab={() => setOpen(false)}
          {...(props.state !== undefined ? { state: props.state } : {})}
          onRetry={props.onRetry}
          emptyMessage={props.emptyMessage ?? 'No options available.'}
          renderOption={props.renderOption}
          renderIcon={props.renderIcon}
          ariaLabel={props.label}
        />
      </>
    )
  }

  const wrapperClassName =
    trigger === 'field' || trigger === 'row' ? 'block w-full' : 'inline-block'

  return (
    <div ref={wrapRef} className={cn(wrapperClassName, props.className)}>
      <SelectorSurface
        label={props.label}
        open={open}
        onOpenChange={setOpen}
        presentation={presentation}
        trigger={triggerNode}
        triggerClassName={triggerClass(trigger, active, props.triggerClassName)}
        triggerTestId={props.testId}
        triggerRole={roles.triggerRole === 'combobox' ? 'combobox' : undefined}
        popupRole={roles.popupRole}
        triggerLabel={trigger === 'icon' || trigger === 'none' ? props.label : undefined}
        disabled={props.disabled}
        wrapperClassName="block w-full"
        align={align}
        headerAction={headerAction}
        doneLabel={props.kind === 'multi' ? labels.done : undefined}
        footer={props.footer}
      >
        {body}
      </SelectorSurface>
    </div>
  )
}
