/**
 * use-leave-guard — holds the removal of the screen on top while it has an unsaved draft, whatever
 * asked for it (the shell's Back, the system's, a swipe), and asks before the draft is lost.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import { useConfirm } from '@dominevo/viewer-kit'
import { useMediaFrame } from './media-frame.js'
import { useMediaT } from './use-media-t.js'

interface Dispatcher {
  readonly dispatch: (action: unknown) => void
}

export function useLeaveGuard(dirty: boolean): void {
  const t = useMediaT()
  const confirm = useConfirm()
  const { noteStay } = useMediaFrame()
  const navigation = useNavigation<Dispatcher>()
  /** The action to replay. Set first, so the hold is off by the time it runs. */
  const [leaving, setLeaving] = useState<{ readonly action: unknown } | null>(null)
  const asking = useRef(false)
  usePreventRemove(dirty && leaving === null, ({ data }) => {
    // Back pressed again while the question is open: one question
    if (asking.current) return
    asking.current = true
    void confirm({
      title: t('media.settings.discard.title'),
      message: t('media.settings.discard.message'),
      confirmLabel: t('media.settings.discard.confirm'),
      cancelLabel: t('media.settings.discard.keep'),
      destructive: true,
    }).then((leave) => {
      asking.current = false
      if (leave) setLeaving({ action: data.action })
      else noteStay()
    })
  })
  useEffect(() => {
    if (leaving === null) return
    navigation.dispatch(leaving.action)
    setLeaving(null)
  }, [leaving, navigation])
}
