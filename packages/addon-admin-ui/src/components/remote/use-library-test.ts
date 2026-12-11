/**
 * "Test" for a code that is not saved yet. A saved key is tested through
 * `remote.sendCommand` (the BindingPanel's Test); a library code has no saved
 * role, so it goes out through the call a press of that key would make: the
 * transmitter's own `send`, with the binding's timings and settings.
 */
import type { RemoteBinding } from '@dominevo/types'
import { useIrTransmitterSend } from '@dominevo/ui-library'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { sendInputOf } from './ir-library-model'

export interface LibraryTest {
  /** What the last test of this key said, or null before any. */
  readonly results: Readonly<Record<string, string>>
  readonly pending: string | null
  readonly run: (id: string, binding: RemoteBinding) => void
}

export function useLibraryTest(): LibraryTest {
  const { t } = useTranslation()
  const send = useIrTransmitterSend()
  const [results, setResults] = useState<Readonly<Record<string, string>>>({})
  const [pending, setPending] = useState<string | null>(null)
  const run = (id: string, binding: RemoteBinding): void => {
    const input = sendInputOf(binding)
    if (input === null) return
    setPending(id)
    send
      .mutateAsync(input)
      .then(() => setResults((prev) => ({ ...prev, [id]: t('remote.library.testSent') })))
      .catch((err: unknown) =>
        setResults((prev) => ({
          ...prev,
          [id]: t('remote.library.testFailed', {
            reason: err instanceof Error ? err.message : String(err),
          }),
        })),
      )
      .finally(() => setPending(null))
  }
  return { results, pending, run }
}
