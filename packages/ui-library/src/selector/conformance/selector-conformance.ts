/**
 * Behaviour cases every selector renderer's spec must run, web and React
 * Native alike. A renderer implements `SelectorHarness` over its own
 * component; the cases say what must hold. No test framework imported:
 * a failed case throws.
 */
import { selectorHeaderAction, toggleSelectorValue } from '../core/selector-model'
import type { SelectorOption } from '../core/selector-types'

export interface SelectorHarness {
  /** Multi selection after the operator ticks `value`. */
  toggle(value: string): readonly string[]
  /** Single selection: what `onChange` received after picking `value`, and whether it closed. */
  pick(value: string): { readonly committed: string; readonly closed: boolean }
  /** The header action the open multi selector shows with `emptyMeans` and the current ticks. */
  headerActionKind(emptyMeans: 'all' | 'none'): 'all' | 'clear' | null
}

export interface SelectorConformanceCase {
  readonly name: string
  readonly run: (harness: SelectorHarness) => void
}

function expectEqual<T>(actual: T, expected: T, what: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

export const SELECTOR_CONFORMANCE_CASES: readonly SelectorConformanceCase[] = [
  {
    name: 'a single choice commits on pick and closes',
    run: (h) => {
      const r = h.pick('c2')
      expectEqual(r.committed, 'c2', 'committed value')
      expectEqual(r.closed, true, 'closed after pick')
    },
  },
  {
    name: 'a multi toggle applies at once and adds the value',
    run: (h) => {
      expectEqual(h.toggle('c1'), ['c1'], 'after first toggle')
    },
  },
  {
    name: 'toggling a ticked value removes it',
    run: (h) => {
      h.toggle('c1')
      expectEqual(h.toggle('c1'), [], 'after second toggle')
    },
  },
  {
    name: 'an empty multi means All for a filter and shows no action for a pick list',
    run: (h) => {
      expectEqual(h.headerActionKind('all'), 'all', 'filter header action')
      expectEqual(h.headerActionKind('none'), null, 'pick list header action')
    },
  },
  {
    name: 'a ticked multi shows Clear for a pick list',
    run: (h) => {
      h.toggle('c1')
      expectEqual(h.headerActionKind('none'), 'clear', 'pick list header action')
    },
  },
]

/** The harness over the core alone: proves the cases hold for the shared behaviour. */
export function coreHarness(options: readonly SelectorOption[]): SelectorHarness {
  let ticked: readonly string[] = []
  return {
    toggle(value) {
      ticked = toggleSelectorValue(ticked, value)
      return ticked
    },
    pick(value) {
      const known = options.some((o) => o.value === value)
      if (!known) throw new Error(`unknown option ${value}`)
      return { committed: value, closed: true }
    },
    headerActionKind(emptyMeans) {
      return selectorHeaderAction(emptyMeans, ticked.length)?.kind ?? null
    },
  }
}
