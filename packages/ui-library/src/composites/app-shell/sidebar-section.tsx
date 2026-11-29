import { type JSX, type ReactNode, useId } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives'
import { SIDEBAR_ACCENT_CLASSES, type SidebarAccent } from './sidebar-accent'

export interface SidebarSectionGroupProps {
  label: string
  icon: LucideIcon
  accent: SidebarAccent
  /** The operator folded it. Ignored while `forcedOpen`. */
  collapsed: boolean
  /** The current route lives here: always open, the header does not fold it. */
  forcedOpen?: boolean
  onToggle: () => void
  children: ReactNode
}

/** A foldable sidebar section: tinted icon chip + label header, then its items. */
export function SidebarSectionGroup({
  label,
  icon: Icon,
  accent,
  collapsed,
  forcedOpen = false,
  onToggle,
  children,
}: SidebarSectionGroupProps): JSX.Element {
  const bodyId = useId()
  const open = forcedOpen || !collapsed
  return (
    <div className="pt-3">
      <Button
        variant="unstyled"
        aria-expanded={open}
        aria-controls={bodyId}
        aria-disabled={forcedOpen || undefined}
        onClick={() => {
          if (!forcedOpen) onToggle()
        }}
        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span
          className={cn(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md',
            SIDEBAR_ACCENT_CLASSES[accent].chip,
          )}
        >
          <Icon className="h-3 w-3" />
        </span>
        <span className="flex-1 truncate text-[10px] font-semibold uppercase tracking-widest text-foreground-subtle">
          {label}
        </span>
        <ChevronDown
          className={cn(
            'h-3 w-3 shrink-0 text-foreground-subtle transition-transform',
            !open && '-rotate-90',
            forcedOpen && 'opacity-30',
          )}
        />
      </Button>
      <div id={bodyId} hidden={!open} className="mt-1 space-y-0.5">
        {children}
      </div>
    </div>
  )
}
