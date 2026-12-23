/**
 * The floating "boot probe failed" notice. The probe is non-blocking, so the
 * tree is already up behind it: the banner is only a warning, and the operator
 * can dismiss it. `useBootGate` removes it by itself once the probe succeeds.
 */
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, ErrorBox } from '@dominevo/ui-library'

export interface BootProbeBannerProps {
  /** The probe failure text. */
  readonly error: string
  readonly onDismiss: () => void
}

export function BootProbeBanner({ error, onDismiss }: BootProbeBannerProps) {
  const { t } = useTranslation()
  return (
    // Safe-area offsets: this banner is `fixed` (viewport-relative) and mounted
    // outside AppLayout, so it inherits none of the shell's inset padding. They
    // collapse to `1rem` when 0.
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] right-[calc(env(safe-area-inset-right)+1rem)] left-4 z-50 max-w-sm shadow-lg sm:left-auto">
      <ErrorBox
        variant="warning"
        message={t('app.bootProbeFailed', {
          defaultValue: 'Boot probe failed: {{error}}. Retrying in the background.',
          error,
        })}
        action={
          <Button
            variant="ghost"
            size="xs"
            aria-label={t('app.dismiss', 'Dismiss')}
            onClick={onDismiss}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </Button>
        }
        className="bg-background-elevated"
      />
    </div>
  )
}
