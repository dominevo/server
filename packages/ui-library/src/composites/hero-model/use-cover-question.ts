import { useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useConfirmIfAvailable } from '../confirm-dialog'
import { confirmCopy, type ConfirmSubject } from './confirm-copy'

export interface CoverQuestion {
  /** `false`: the movement has to be asked and nothing here can ask, so it is not offered. */
  readonly canMove: boolean
  /** Counts the refusals: a slider drawn anew (its `key`) shows the real value again. */
  readonly refusals: number
  /** Runs `move`, after a yes when the cover asks. Stop never goes through here. */
  readonly ask: (move: () => void, what: Omit<ConfirmSubject, 'device'>) => void
}

/** The one question the web controls of a cover ask before it moves, by its name (planning#1422). */
export function useCoverQuestion(asks: boolean, device: string | undefined): CoverQuestion {
  const t = useUiText()
  const confirm = useConfirmIfAvailable()
  const [refusals, setRefusals] = useState(0)
  if (!asks) return { canMove: true, refusals, ask: (move) => move() }
  if (confirm === undefined) return { canMove: false, refusals, ask: () => undefined }
  return {
    canMove: true,
    refusals,
    ask: (move, what) => {
      const copy = confirmCopy('press', t, {
        ...what,
        ...(device === undefined ? {} : { device }),
      })
      void confirm({
        title: copy.title,
        message: copy.message,
        confirmLabel: copy.confirm,
        variant: 'default',
      }).then((ok) => (ok ? move() : setRefusals((n) => n + 1)))
    },
  }
}
