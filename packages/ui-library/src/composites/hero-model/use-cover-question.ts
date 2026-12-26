import { useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useConfirmIfAvailable } from '../confirm-dialog'
import { confirmCopy } from './confirm-copy'

export interface CoverQuestion {
  /** `false`: the movement has to be asked and nothing here can ask, so it is not offered. */
  readonly canMove: boolean
  /** Counts the refusals: a slider drawn anew (its `key`) shows the real value again. */
  readonly refusals: number
  /** Runs `move`, after a yes when the cover asks. Stop never goes through here. */
  readonly ask: (move: () => void) => void
}

/** The one question every web control of a cover asks before it moves (planning#1422). */
export function useCoverQuestion(asks: boolean): CoverQuestion {
  const t = useUiText()
  const confirm = useConfirmIfAvailable()
  const [refusals, setRefusals] = useState(0)
  if (!asks) return { canMove: true, refusals, ask: (move) => move() }
  if (confirm === undefined) return { canMove: false, refusals, ask: () => undefined }
  const copy = confirmCopy('press', t)
  return {
    canMove: true,
    refusals,
    ask: (move) => {
      void confirm({
        title: copy.title,
        message: copy.message,
        confirmLabel: copy.confirm,
        variant: 'default',
      }).then((ok) => (ok ? move() : setRefusals((n) => n + 1)))
    },
  }
}
