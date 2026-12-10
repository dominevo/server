import { type JSX, type ReactNode, useId, useMemo, useState } from 'react'
import { useSelectorPresentation } from '../../hooks/use-selector-presentation'
import { isSearchable, toggleSelectorValue } from '../core/selector-model'
import type { SelectorGroup, SelectorLabels, SelectorOption } from '../core/selector-types'
import { DEFAULT_SELECTOR_LABELS } from './selector-labels'
import { SelectorList, buildSelectorRows } from './SelectorList'

interface SelectorInlineListBase {
  /** Accessible name of the list. */
  readonly label: string
  readonly options?: readonly SelectorOption[]
  readonly groups?: readonly SelectorGroup[]
  readonly searchable?: boolean | 'auto'
  readonly renderOption?: (option: SelectorOption) => ReactNode
  /** An icon is data: the host maps the id. */
  readonly renderIcon?: (iconId: string) => ReactNode
  /** Shown when there is nothing to pick. Required: this package has no i18n, the caller localises it. */
  readonly emptyMessage: string
  /** `noMatches` is required for the same reason; the rest fall back to the selector defaults. */
  readonly labels: Partial<SelectorLabels> & Pick<SelectorLabels, 'noMatches'>
}

export type SelectorInlineListProps =
  | (SelectorInlineListBase & {
      readonly kind: 'single'
      /** The ticked value. */
      readonly value?: string | null
      /** A row was chosen (click, Enter, Space). */
      readonly onPick: (value: string) => void
    })
  | (SelectorInlineListBase & {
      readonly kind: 'menu'
      /** A row was chosen (click, Enter, Space). */
      readonly onPick: (value: string) => void
    })
  | (SelectorInlineListBase & {
      readonly kind: 'multi'
      /** The ticked values; the owner keeps them (a draft, a form). */
      readonly value: readonly string[]
      readonly onChange: (next: readonly string[]) => void
      readonly maxItems?: number
    })

/**
 * A selector list that is part of the page (a dialog step, a panel) rather than
 * an overlay: the same rows, search, keyboard and windowing as `Selector`, with
 * no trigger and no popover. The owner keeps the choice.
 */
export function SelectorInlineList(props: SelectorInlineListProps): JSX.Element {
  const presentation = useSelectorPresentation()
  const listId = useId()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const labels = useMemo(() => ({ ...DEFAULT_SELECTOR_LABELS, ...props.labels }), [props.labels])
  const selected: readonly string[] =
    props.kind === 'multi'
      ? props.value
      : props.kind === 'single' && props.value !== undefined && props.value !== null
        ? [props.value]
        : []
  const count =
    props.groups !== undefined
      ? props.groups.reduce((n, g) => n + g.options.length, 0)
      : (props.options ?? []).length
  const searchable = props.kind !== 'menu' && isSearchable(count, props.searchable)
  const rows = useMemo(
    () =>
      buildSelectorRows({
        options: props.options,
        groups: props.groups,
        query,
        selected,
        pinned: [],
        serverFiltered: false,
        pinSelected: false,
      }),
    // `selected` is rebuilt per render; the rows follow its content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.options, props.groups, query, selected.join('\u0000')],
  )
  return (
    <SelectorList
      kind={props.kind}
      rows={rows}
      selected={selected}
      presentation={presentation}
      labels={labels}
      listId={listId}
      searchable={searchable}
      query={query}
      onQueryChange={setQuery}
      activeIndex={activeIndex}
      onActiveChange={setActiveIndex}
      onActivate={(option) => {
        if (props.kind === 'multi') {
          props.onChange(toggleSelectorValue(props.value, option.value, props.maxItems))
        } else {
          props.onPick(option.value)
        }
      }}
      onTab={() => undefined}
      emptyMessage={props.emptyMessage}
      renderOption={props.renderOption}
      renderIcon={props.renderIcon}
      ariaLabel={props.label}
    />
  )
}
