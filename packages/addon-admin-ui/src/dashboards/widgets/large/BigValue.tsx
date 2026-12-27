/** The one number a large reading is about. */
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'

export interface BigValueProps {
  readonly className?: string
  readonly children: ReactNode
}

export const BigValue = ({ className, children }: BigValueProps): ReactNode => (
  <p
    className={cn(
      'shrink-0 truncate text-3xl font-bold leading-9 tabular-nums text-foreground',
      className,
    )}
  >
    {children}
  </p>
)
