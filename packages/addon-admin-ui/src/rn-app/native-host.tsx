/** What the dashboards ask of the app around them, given by the phone app over the viewer's kit. */
import { LocaleSchema } from '@dominevo/types'
import { useCapClient, useHubUrl, useKitFrameActive, useKitLanguage } from '@dominevo/viewer-kit'
import { type ReactNode, useLayoutEffect, useMemo, useState } from 'react'
import { type DashboardHost, DashboardHostContext } from '../dashboards/data/host'
import { createHubReads } from './hub-reads'
import { useKitDeviceChanges, useKitHubConnection } from './kit-parts'
import { HOME_WORDS, useWords } from './words'

/**
 * The person key of the data layer. The viewer gives no key of the person, and needs to give none:
 * it remounts the whole app and hands it a new query client when the person or the hub changes, and
 * `useKitStorage` / `useKitPlace` are kept per person. So nothing read for one reaches the next, as
 * long as this app keeps no data in a module variable. The one it keeps, the rows marked as replaced,
 * is kept under `hubKey`.
 */
export const PERSON = 'signed-in'

interface Flag {
  readonly read: () => boolean
  readonly subscribe: (changed: () => void) => () => void
  readonly set: (next: boolean) => void
}

/** A value of a hook as the data layer reads it: asked, and told when it changes. */
function useFlag(value: boolean): Flag {
  const [flag] = useState<Flag>(() => {
    let current = value
    const listeners = new Set<() => void>()
    return {
      read: () => current,
      subscribe: (changed) => {
        listeners.add(changed)
        return () => void listeners.delete(changed)
      },
      set: (next) => {
        if (next === current) return
        current = next
        for (const changed of listeners) changed()
      },
    }
  })
  useLayoutEffect(() => flag.set(value), [flag, value])
  return flag
}

function useHubReads(): ReturnType<typeof createHubReads> {
  const client = useCapClient()
  return useMemo(() => createHubReads(client), [client])
}

function useDeviceChanges(ids: ReadonlySet<number>, changed: () => void): void {
  useKitDeviceChanges([...ids], changed)
}

/** The kit tells nothing of these yet: the intervals and the read on coming back cover them. */
const untold = (): void => {}

interface NativeDashboardHostProps {
  readonly children: ReactNode
}

export function NativeDashboardHost({ children }: NativeDashboardHostProps): ReactNode {
  // "Connecting" is not connected: no command leaves for a hub that may not be there.
  const connected = useFlag(useKitHubConnection().status === 'connected')
  const seen = useFlag(useKitFrameActive())
  const language = LocaleSchema.safeParse(useKitLanguage().resolved.slice(0, 2)).data ?? 'en'
  const text = useWords()
  const hubKey = useHubUrl()('/')
  const host = useMemo<DashboardHost>(
    () => ({
      useHub: useHubReads,
      connection: { isConnected: connected.read, subscribe: connected.subscribe },
      hubKey,
      attention: { isSeen: seen.read, subscribe: seen.subscribe },
      personId: PERSON,
      language,
      words: {
        homeWords: HOME_WORDS,
        owner: text('dashboardsApp.owner'),
        nameless: text('dashboardsApp.nameless'),
      },
      useDeviceChanges,
      useStructureChanges: untold,
      useDashboardsChanged: untold,
    }),
    [connected, seen, hubKey, language, text],
  )
  return <DashboardHostContext.Provider value={host}>{children}</DashboardHostContext.Provider>
}
