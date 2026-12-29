import { useCallback } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useConfirmIfAvailable } from '../confirm-dialog'
import { confirmCopy } from './confirm-copy'

export interface GuardedQuestion {
  /** `false`: nothing here can ask, so no command is offered. */
  readonly canAsk: boolean
  /**
   * `true` after a yes. With `run` the question stays until that ends, and says why when it is
   * refused; without it the caller runs the command.
   */
  readonly ask: (label: string, run?: () => Promise<unknown>) => Promise<boolean>
}

/**
 * The one question the web controls of a lock and of an alarm ask before every command, locking and
 * arming included, by the name of the device (planning#1695). The press that opens it never answers it.
 * Their cards have their own two-press buttons (`ArmedButton`) with the same rule.
 */
export function useGuardedQuestion(device: string | undefined): GuardedQuestion {
  const t = useUiText()
  const confirm = useConfirmIfAvailable()
  const ask = useCallback(
    async (label: string, run?: () => Promise<unknown>): Promise<boolean> => {
      if (confirm === undefined) return false
      return confirm({
        title:
          device === undefined || device === ''
            ? `${label}?`
            : t('deviceHero.model.confirm.named', '{{device}}: {{label}}?', { device, label }),
        message: confirmCopy('press', t, { label }).message,
        confirmLabel: label,
        deliberate: true,
        ...(run === undefined ? {} : { action: run }),
      })
    },
    [confirm, device, t],
  )
  return { canAsk: confirm !== undefined, ask }
}
