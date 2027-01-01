/**
 * The background a page chose, behind everything it draws: two tokens of the theme, low enough for
 * the words that lie on it, fading into the plain page. Nothing for a page without one.
 */
import type { DashboardBackground } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'

/** Top to bottom; each ends in the plain page, so the tint never colours a whole long page. */
export const PAGE_TINTS: Readonly<Record<DashboardBackground, string>> = {
  mist: 'from-info to-background',
  dawn: 'from-heat via-primary to-background',
  dusk: 'from-primary to-background',
  meadow: 'from-success via-info to-background',
  slate: 'from-foreground-muted to-background',
  sand: 'from-warning via-foreground-muted to-background',
}

export interface PageBackgroundProps {
  readonly preset: DashboardBackground | null
  readonly className?: string
}

export function PageBackground({ preset, className }: PageBackgroundProps): ReactNode {
  if (preset === null) return null
  return (
    <div
      aria-hidden
      data-testid="page-background"
      data-preset={preset}
      className={cn(
        'pointer-events-none absolute inset-x-0 top-0 -z-10 h-full max-h-dvh bg-linear-to-b opacity-20',
        PAGE_TINTS[preset],
        className,
      )}
    />
  )
}
