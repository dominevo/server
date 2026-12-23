/**
 * net-context-menu — which table row a right click landed on (web and desktop only). The kit's table owns
 * its rows, so a row is recognised by the marker the app's own cell carries (`data-testid="<prefix><key>"`):
 * the nearest ancestor of the click that holds exactly one marker is that row.
 */

/** The slice of a DOM element this lookup reads. */
export interface MenuMark {
  getAttribute(name: string): string | null
}
export interface MenuNode {
  readonly parentElement: MenuNode | null
  querySelectorAll(selector: string): ArrayLike<MenuMark>
}

/** How far up a click is followed before giving up: a row is a handful of wrappers deep. */
const MAX_DEPTH = 12

/** The key of the row under `target`, or `null` when the click was not on one row. */
export function rowKeyAt(target: MenuNode | null, prefix: string): string | null {
  const selector = `[data-testid^="${prefix}"]`
  let at = target
  for (let depth = 0; at !== null && depth < MAX_DEPTH; depth += 1) {
    const marks = at.querySelectorAll(selector)
    if (marks.length > 1) return null
    const only = marks[0]
    if (only !== undefined) {
      const id = only.getAttribute('data-testid')
      return id === null ? null : id.slice(prefix.length)
    }
    at = at.parentElement
  }
  return null
}
