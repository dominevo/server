import { Children, Fragment, isValidElement, type ReactNode } from 'react'

/** One row of the dropdown list, flattened from `options` or `<option>` children. */
export interface SelectEntry {
  readonly value: string
  readonly label: string
  readonly disabled: boolean
  /** A second line under the label; it wraps. */
  readonly detail?: string
  /** The `<optgroup label>` this row sits under, if any. */
  readonly group: string | null
}

export interface SelectOptionInput {
  readonly value: string
  readonly label: string
  readonly disabled?: boolean
  readonly detail?: string
}

/** Plain text of a node, the way a native `<option>` would render it. */
export function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

interface OptionElementProps {
  readonly value?: string | number
  readonly disabled?: boolean
  readonly label?: string
  readonly children?: ReactNode
}

function collect(children: ReactNode, group: string | null, out: SelectEntry[]): void {
  for (const child of Children.toArray(children)) {
    if (!isValidElement<OptionElementProps>(child)) continue
    if (child.type === Fragment) {
      collect(child.props.children, group, out)
    } else if (child.type === 'optgroup') {
      collect(child.props.children, child.props.label ?? '', out)
    } else if (child.type === 'option') {
      const label = nodeText(child.props.children)
      out.push({
        value: child.props.value === undefined ? label : String(child.props.value),
        label: child.props.label ?? label,
        disabled: child.props.disabled === true,
        group,
      })
    }
  }
}

/** The list the dropdown shows: `options` first, then parsed `<option>`/`<optgroup>` children. */
export function parseSelectEntries(
  options: readonly SelectOptionInput[] | undefined,
  children: ReactNode,
): SelectEntry[] {
  const out: SelectEntry[] = (options ?? []).map((o) => ({
    value: o.value,
    label: o.label,
    disabled: o.disabled === true,
    ...(o.detail !== undefined ? { detail: o.detail } : {}),
    group: null,
  }))
  collect(children, null, out)
  return out
}

// The keyboard helpers live in the DOM-free selector core; kept importable from here.
export { findByPrefix, nextEnabled } from '../selector/core/selector-keyboard'
