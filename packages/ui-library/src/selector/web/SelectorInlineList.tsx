import { type JSX, type ReactNode, useId, useMemo, useState } from 'react'
import { useSelectorPresentation } from '../../hooks/use-selector-presentation'
import { isSearchable } from '../core/selector-model'
import type { SelectorGroup, SelectorLabels, SelectorOption } from '../core/selector-types'
import { DEFAULT_SELECTOR_LABELS } from './selector-labels'
import { SelectorList, buildSelectorRows } from './SelectorList'

export interface SelectorInlineListProps {
  readonly kind: 'single' | 'menu'
  /** Accessible name of the list. */
  readonly label: string
  readonly options?: readonly SelectorOption[]
  readonly groups?: readonly SelectorGroup[]
  /** The ticked value, for `single`. */
  readonly value?: string | null
  /** A row was chosen (click, Enter, Space). */
  readonly onPick: (value: string) => void
  readonly searchable?: boolean | 'auto'
  readonly renderOption?: (option: SelectorOption) => ReactNode
  /** Shown when there is nothing to pick. Required: this package has no i18n, the caller localises it. */
  readonly emptyMessage: string
  /** `noMatches` is required for the same reason; the rest fall back to the selector defaults. */
  readonly labels: Partial<SelectorLabels> & Pick<SelectorLabels, 'noMatches'>
}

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
    props.kind === 'single' && props.value !== undefined && props.value !== null
      ? [props.value]
      : []
  const count =
    props.groups !== undefined
      ? props.groups.reduce((n, g) => n + g.options.length, 0)
      : (props.options ?? []).length
  const searchable = props.kind === 'single' && isSearchable(count, props.searchable)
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
      onActivate={(option) => props.onPick(option.value)}
      onTab={() => undefined}
      emptyMessage={props.emptyMessage}
      renderOption={props.renderOption}
      ariaLabel={props.label}
    />
  )
}
