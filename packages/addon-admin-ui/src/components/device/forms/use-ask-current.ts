import { useDeviceManagerSetDeviceForm } from '@dominevo/ui-library'
import type { SetDeviceFormResult } from '@dominevo/types'
import { useRef, useState } from 'react'
import { converts } from './device-form-model'

export interface AskCurrentInput {
  readonly deviceId: number
  /** The form the page shows as in force. */
  readonly currentKey: string
  readonly onAnswer: (result: SetDeviceFormResult) => void
  /** The form asked for is not in force any more: it has to be looked at first. */
  readonly onPreview: () => void
  /** A call failed, so what is on the page may be old. */
  readonly onUnanswered: () => void
}

export interface AskFailure {
  readonly message: string
  /** `check`: nothing was sent yet. `change`: nobody answered whether anything was done. */
  readonly at: 'check' | 'change'
}

export interface AskCurrent {
  readonly ask: () => void
  readonly asking: boolean
  readonly failure: AskFailure | null
}

/**
 * Ask for the form in force again: the hub tries once more to give back what is not the device's.
 * The hub judges first. The device may have changed since the page was read, and then the same
 * question would convert it: that is never sent from here, it opens the preview.
 */
export function useAskCurrent(input: AskCurrentInput): AskCurrent {
  const { deviceId, currentKey: key, onAnswer, onPreview, onUnanswered } = input
  const { mutateAsync } = useDeviceManagerSetDeviceForm()
  const [asking, setAsking] = useState(false)
  const [failure, setFailure] = useState<AskFailure | null>(null)
  const busy = useRef(false)

  const run = async (): Promise<void> => {
    if (busy.current) return
    busy.current = true
    setAsking(true)
    setFailure(null)
    let at: AskFailure['at'] = 'check'
    try {
      const seen = await mutateAsync({ deviceId, key, dryRun: true })
      if (converts(seen)) return onPreview()
      if (seen.status === 'refused') return onAnswer(seen)
      at = 'change'
      const result = await mutateAsync({ deviceId, key, dryRun: false, stamp: seen.stamp })
      if (result.status === 'refused' && converts(result)) return onPreview()
      onAnswer(result)
    } catch (err: unknown) {
      setFailure({ at, message: err instanceof Error ? err.message : String(err) })
      onUnanswered()
    } finally {
      busy.current = false
      setAsking(false)
    }
  }
  return { ask: () => void run(), asking, failure }
}
