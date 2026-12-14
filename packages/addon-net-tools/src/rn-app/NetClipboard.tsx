/**
 * NetClipboard — the files copied on one host, held for the app's lifetime so another host's Files can paste
 * them. Only the multi-host shell provides it: without a provider (`useNetClipboard()` is `null`) the Files
 * browser offers no Copy / Move, exactly as before.
 */
import React, { createContext, useContext, useMemo, useState } from 'react'
import type { FileClip } from './net-clipboard.js'

export interface NetClipboardValue {
  readonly clip: FileClip | null
  readonly setClip: (next: FileClip | null) => void
}

const NetClipboardContext = createContext<NetClipboardValue | null>(null)

export function NetClipboardProvider({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  const [clip, setClip] = useState<FileClip | null>(null)
  const value = useMemo((): NetClipboardValue => ({ clip, setClip }), [clip])
  return <NetClipboardContext.Provider value={value}>{children}</NetClipboardContext.Provider>
}

export function useNetClipboard(): NetClipboardValue | null {
  return useContext(NetClipboardContext)
}
