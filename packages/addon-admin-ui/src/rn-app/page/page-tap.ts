/** What a tap on a widget with a part of its own does, as on the web: the page it was set to open. */
import type { PageCellProps } from './PageCell'

export function pageTapOf({
  widget,
  tapTitle,
  onPage,
}: Pick<PageCellProps, 'widget' | 'tapTitle' | 'onPage'>): (() => void) | undefined {
  const tap = widget.tap?.kind === 'page' ? widget.tap.pageId : undefined
  // A page the dashboard no longer has opens nothing.
  return tap === undefined || tapTitle === undefined ? undefined : () => onPage(tap)
}
