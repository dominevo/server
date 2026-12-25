/** A widget that lists things, as a tile: its icon and its name above, the list under them. */
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { useDisplayIconResolver } from '@dominevo/ui-library'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconTile, TONE_FILL } from './TileFrame'

export interface ListTileProps {
  readonly icon: LucideIcon
  readonly name: string
  readonly look?: DashboardWidgetLook | undefined
  readonly children: ReactNode
}

export function ListTile({ icon, name, look, children }: ListTileProps): ReactNode {
  const iconOf = useDisplayIconResolver()
  const chosen = look?.icon === undefined ? null : iconOf(look.icon)
  const hidden = look?.title === 'hidden'
  return (
    <section aria-label={name} className="flex h-full flex-col bg-surface p-3">
      {!hidden && (
        <div className="flex items-center gap-2.5 pb-2">
          <IconTile
            icon={chosen ?? icon}
            {...(look?.accent && { className: TONE_FILL[look.accent] })}
          />
          <p className="truncate text-sm font-semibold text-foreground">{name}</p>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  )
}
