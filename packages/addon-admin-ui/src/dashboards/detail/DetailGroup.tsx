/** One row of a detail: what it is, what it says, and under it what can be done. */
import type { ReactNode } from 'react'
import { useIcon } from '../widgets/TileFrame'

export interface DetailGroupProps {
  readonly icon: string
  readonly label: string | null
  readonly status?: ReactNode
  readonly children?: ReactNode
}

export function DetailGroup({ icon, label, status, children }: DetailGroupProps): ReactNode {
  const Icon = useIcon(icon)
  return (
    <section
      {...(label !== null && { 'aria-label': label })}
      className="flex flex-col gap-2.5 border-t border-border py-3 empty:hidden"
    >
      {(label !== null || Boolean(status)) && (
        <div className="flex items-center gap-2.5 text-sm">
          <Icon className="size-4 shrink-0 text-foreground-muted" aria-hidden />
          <span className="min-w-0 flex-1 text-foreground">{label}</span>
          <span className="text-right text-foreground-muted">{status}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>
    </section>
  )
}
