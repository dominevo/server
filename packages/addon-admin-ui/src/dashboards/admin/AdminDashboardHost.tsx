/** What the dashboards ask of the app, given by the admin UI. */
import { EventCategory, SUPPORTED_LOCALES } from '@dominevo/types'
import { heroLang, useLiveEvent, useTrpcClient } from '@dominevo/ui-library'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'
import { type DashboardAttention, type DashboardHost, DashboardHostContext } from '../data/host'
import { fieldOf } from '../data/read-errors'
import { pageConnection } from './page-connection'

const attention: DashboardAttention = {
  isSeen: () => document.visibilityState !== 'hidden',
  subscribe: (changed) => {
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  },
}

function numberAt(value: unknown, key: string): number | undefined {
  const found = fieldOf(value, key)
  return typeof found === 'number' ? found : undefined
}

/** An event names its device in its data or as its source. */
function useDeviceChanges(ids: ReadonlySet<number>, changed: () => void): void {
  useLiveEvent(EventCategory.DeviceStateChanged, ({ data, source }) => {
    const about =
      numberAt(data, 'deviceId') ?? (source.type === 'device' ? numberAt(source, 'id') : undefined)
    if (about !== undefined && ids.has(about)) changed()
  })
}

function useStructureChanges(changed: () => void): void {
  useLiveEvent(EventCategory.DeviceMetaChanged, changed)
  useLiveEvent(EventCategory.DeviceRegistered, changed)
  useLiveEvent(EventCategory.DeviceUnregistered, changed)
  useLiveEvent(EventCategory.DeviceEnabled, changed)
  useLiveEvent(EventCategory.DeviceDisabled, changed)
}

function useDashboardsChanged(changed: (id: string | undefined) => void): void {
  useLiveEvent(EventCategory.DashboardsChanged, ({ data }) => {
    const id = fieldOf(data, 'id')
    changed(typeof id === 'string' ? id : undefined)
  })
}

const PAGE_HUB = 'page'

export function AdminDashboardHost({ children }: { readonly children: ReactNode }): ReactNode {
  const personId = useAuth().user?.id
  const { t, i18n } = useTranslation()
  const language = heroLang(i18n.language)
  const words = useMemo(
    () => ({
      homeWords: SUPPORTED_LOCALES.map((locale) =>
        i18n.getFixedT(locale)('dashboards.people.homeWord'),
      ),
      owner: t('dashboards.people.owner'),
      nameless: t('dashboards.people.nameless'),
    }),
    [t, i18n],
  )
  const host = useMemo<DashboardHost>(
    () => ({
      useHub: useTrpcClient,
      connection: pageConnection,
      // A page talks to the one hub that served it, and what it keeps goes with the page.
      hubKey: PAGE_HUB,
      attention,
      personId,
      language,
      words,
      useDeviceChanges,
      useStructureChanges,
      useDashboardsChanged,
    }),
    [personId, language, words],
  )
  return <DashboardHostContext.Provider value={host}>{children}</DashboardHostContext.Provider>
}
