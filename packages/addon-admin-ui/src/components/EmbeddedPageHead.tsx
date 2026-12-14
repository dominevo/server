/**
 * The head of a page hosted as a tab: `AdminPage embedded` draws no header, so the
 * page's one-line description and its primary action sit in the body, above it.
 */
import type { ReactElement, ReactNode } from 'react'

export interface EmbeddedPageHeadProps {
  readonly subtitle: ReactNode
  readonly actions: ReactNode
}

export function EmbeddedPageHead({ subtitle, actions }: EmbeddedPageHeadProps): ReactElement {
  return (
    <div
      className="flex flex-wrap items-start justify-between gap-2 pb-3"
      data-testid="embedded-head"
    >
      <p className="min-w-0 flex-1 text-sm text-foreground-muted">{subtitle}</p>
      <div className="shrink-0">{actions}</div>
    </div>
  )
}
