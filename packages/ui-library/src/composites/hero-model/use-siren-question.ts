import { isSiren } from '@dominevo/types'
import { useUiText } from '../../contexts/ui-text'
import { useConfirmIfAvailable } from '../confirm-dialog'
import { confirmCopy } from './confirm-copy'

/** Which device a control drives, as far as the control knows it. */
export interface SirenSubject {
  readonly type: string | null | undefined
  readonly role: string | null | undefined
  readonly name?: string | undefined
}

export interface SirenQuestion {
  /** `false`: it has to be asked and nothing here can ask, so the siren is not sounded from here. */
  readonly canSound: boolean
  /** Runs `sound` at once for any other device, after a yes for a siren; `undefined` = the person said no. */
  readonly ask: <T>(label: string, sound: () => PromiseLike<T>) => Promise<T | undefined>
}

/**
 * The one question every web control asks before it makes a siren sound, whatever drives it: its power, its
 * timer (planning#1422). Turning it off, stopping and cancelling never go through here. A card with its own
 * two-press button (`ArmedButton`) has asked already.
 */
export function useSirenQuestion({ type, role, name }: SirenSubject): SirenQuestion {
  const t = useUiText()
  const confirm = useConfirmIfAvailable()
  if (!isSiren(type ?? '', role)) return { canSound: true, ask: async (_label, sound) => sound() }
  return {
    canSound: confirm !== undefined,
    ask: async (label, sound) => {
      const copy = confirmCopy('press', t, {
        label,
        ...(name === undefined ? {} : { device: name }),
      })
      const yes = await confirm?.({
        title: copy.title,
        message: copy.message,
        confirmLabel: copy.confirm,
        variant: 'default',
      })
      return yes === true ? sound() : undefined
    },
  }
}
