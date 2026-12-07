import { Popover, PopoverContent, PopoverTrigger, Button } from '@dominevo/ui-library'
import { LifeBuoy } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

interface BreakGlassBadgeProps {
  readonly userId: string
  /** Opens the move-the-role dialog; the popover closes first. */
  readonly onMove: () => void
}

/**
 * The emergency-administrator marker: an icon next to the role, no label. Its popover (a click or
 * keyboard activation, so it works on touch too) says what the role is and holds the move action.
 */
export function BreakGlassBadge({ userId, onMove }: BreakGlassBadgeProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const label = t('admin.system.users.badgeBreakGlass', 'Emergency administrator')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={label}
        data-testid={`user-badge-breakglass-${userId}`}
        className="inline-flex items-center rounded-sm p-0.5 text-warning hover:bg-warning/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warning"
      >
        <LifeBuoy className="h-3.5 w-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-2 p-3">
        <p className="text-xs text-foreground-muted" data-testid="breakglass-hint">
          {t(
            'admin.system.users.badgeBreakGlassHint',
            'Emergency administrator: can always sign in with the password, even if the identity provider is down.',
          )}
        </p>
        <Button
          size="sm"
          variant="outline"
          type="button"
          data-testid={`user-breakglass-move-${userId}`}
          onClick={() => {
            setOpen(false)
            onMove()
          }}
        >
          {t('admin.system.users.breakGlassMove', 'Move to another user')}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
