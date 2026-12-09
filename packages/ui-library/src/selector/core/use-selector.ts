/**
 * `useSelector` — open / query / active-row state as a React hook. React only:
 * no DOM, no React Native, so both renderers share it.
 */
import { useCallback, useReducer } from 'react'

export interface SelectorUiState {
  readonly open: boolean
  readonly query: string
  /** Index into the visible rows; -1 = none. */
  readonly activeIndex: number
}

export type SelectorUiAction =
  | { readonly type: 'open' }
  | { readonly type: 'close' }
  | { readonly type: 'query'; readonly query: string }
  | { readonly type: 'active'; readonly index: number }

export const SELECTOR_CLOSED: SelectorUiState = {
  open: false,
  query: '',
  activeIndex: -1,
}

/** Closing forgets the query and the active row: the next open starts clean. */
export function selectorUiReducer(
  state: SelectorUiState,
  action: SelectorUiAction,
): SelectorUiState {
  switch (action.type) {
    case 'open':
      return state.open ? state : { ...SELECTOR_CLOSED, open: true }
    case 'close':
      return SELECTOR_CLOSED
    case 'query':
      return { ...state, query: action.query, activeIndex: -1 }
    case 'active':
      return { ...state, activeIndex: action.index }
  }
}

export interface SelectorController extends SelectorUiState {
  readonly openSelector: () => void
  readonly closeSelector: () => void
  readonly setQuery: (query: string) => void
  readonly setActiveIndex: (index: number) => void
}

export function useSelector(): SelectorController {
  const [state, dispatch] = useReducer(selectorUiReducer, SELECTOR_CLOSED)
  const openSelector = useCallback(() => dispatch({ type: 'open' }), [])
  const closeSelector = useCallback(() => dispatch({ type: 'close' }), [])
  const setQuery = useCallback((query: string) => dispatch({ type: 'query', query }), [])
  const setActiveIndex = useCallback((index: number) => dispatch({ type: 'active', index }), [])
  return { ...state, openSelector, closeSelector, setQuery, setActiveIndex }
}
