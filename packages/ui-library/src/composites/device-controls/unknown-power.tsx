import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { unknownStateLabel } from '../device-card/shell/unknown-state'

export interface UnknownPowerProps {
  /** The device's glyph, drawn faded. */
  readonly icon: ReactNode
  /** The command path is not available right now. */
  readonly busy: boolean
  readonly onPower: (on: boolean) => void
  /** Test id stem: `<stem>-on`, `<stem>-off`. */
  readonly testId: string
  /** `hero`: the framed hero layout; `inline`: just the two buttons and the state word. */
  readonly layout?: 'hero' | 'inline'
}

/**
 * A power surface whose state is not known (planning#1465): the state word, the
 * glyph faded, and On and Off as two explicit commands — never one toggle whose
 * direction is computed from an assumed value. Wording is the device card's
 * (`unknownStateLabel`, `deviceCard.turnOn` / `turnOff`).
 */
export function UnknownPower({
  icon,
  busy,
  onPower,
  testId,
  layout = 'hero',
}: UnknownPowerProps): ReactNode {
  const t = useUiText()
  const buttons = (
    <div className="flex items-center justify-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid={`${testId}-on`}
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation()
          onPower(true)
        }}
      >
        {t('uiLibrary.deviceCard.turnOn', 'Turn on')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid={`${testId}-off`}
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation()
          onPower(false)
        }}
      >
        {t('uiLibrary.deviceCard.turnOff', 'Turn off')}
      </Button>
    </div>
  )
  if (layout === 'inline') {
    return (
      <div
        data-testid={`${testId}-unknown`}
        title={unknownStateLabel(t)}
        className="inline-flex items-center gap-2"
      >
        <span className="hidden text-xs text-foreground-muted sm:inline">
          {unknownStateLabel(t)}
        </span>
        {buttons}
      </div>
    )
  }
  return (
    <div
      data-testid={`${testId}-unknown`}
      className={cn(
        'flex flex-col items-stretch gap-4 rounded-lg border border-border bg-surface p-4',
      )}
    >
      <div className="flex flex-col items-center gap-2">
        <div className="flex h-[150px] w-[150px] items-center justify-center text-foreground-subtle opacity-45">
          {icon}
        </div>
        <span className="text-sm font-medium text-foreground-muted">{unknownStateLabel(t)}</span>
      </div>
      {buttons}
    </div>
  )
}
