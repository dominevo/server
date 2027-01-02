/**
 * What the data of the dashboards asks of the app around it. The admin UI gives it with
 * `AdminDashboardHost`; the phone app will give its own. No web here: this file is part of both.
 *
 * The value stays the same object while the person, the language and the words stay: what changes
 * on its own (the connection, whether the page is seen) is read through a subscription.
 */
import type { System } from '@dominevo/sdk'
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { Sighting } from '../model/sightings'
import type { HubConnection } from './send-over'

type Client = System['trpcClient']

/**
 * The reads of the hub the dashboards make, and no other. Asked while the hub is away, or of a hub
 * without the method, a read rejects: `callFailureOf` and `isNotOnThisHub` say which it was.
 */
export interface DashboardHubReads {
  readonly deviceTiles: Pick<
    Client['deviceTiles'],
    | 'getTiles'
    | 'listSections'
    | 'resolveWidgets'
    | 'getDeviceAttention'
    | 'getSystemSummary'
    | 'getClusterSummary'
    | 'getRecordingSummary'
  >
  readonly places: Pick<Client['places'], 'list'>
  readonly deviceManager: Pick<Client['deviceManager'], 'listAll'>
  readonly calendarsRead: Pick<Client['calendarsRead'], 'listCalendars' | 'listEvents'>
  readonly pipelineAnalytics: {
    readonly listRecentTracks: {
      readonly query: (
        input: Parameters<Client['pipelineAnalytics']['listRecentTracks']['query']>[0],
      ) => Promise<{ readonly tracks: readonly Sighting[] }>
    }
  }
  readonly weatherForecast: Pick<Client['weatherForecast'], 'getForecast' | 'listPlaces'>
  readonly addons: Pick<Client['addons'], 'list'>
  readonly deviceHistory: Pick<Client['deviceHistory'], 'listSeries' | 'query'>
}

type TilesInput = Parameters<Client['deviceTiles']['getTiles']['query']>[0]

/** The language the hub is asked to answer in. */
export type DashboardLanguage = NonNullable<TilesInput['locale']>

/** Whether the person is looking at the dashboards. */
export interface DashboardAttention {
  readonly isSeen: () => boolean
  /** Told when it may have changed; answers how to stop. */
  readonly subscribe: (changed: () => void) => () => void
}

/** The texts of the app that the data is made with. */
export interface DashboardWords {
  /** What a home is called, in every language of the app. */
  readonly homeWords: readonly string[]
  /** For a person of a dashboard who gave no name. */
  readonly owner: string
  readonly nameless: string
}

/** The hooks are called like any other: the same ones for as long as the app runs. */
export interface DashboardHost {
  /** Called by each reader when it draws: signing in again replaces the client. */
  readonly useHub: () => DashboardHubReads
  readonly connection: HubConnection
  /** Which hub this is, the same for as long as it is the same hub: what is kept of one is not said of another. */
  readonly hubKey: string
  readonly attention: DashboardAttention
  /** The signed-in person; absent when nobody is. What is read is kept under it. */
  readonly personId: string | undefined
  readonly language: DashboardLanguage
  readonly words: DashboardWords
  /** `changed` when one of `ids` changed. Events may be dropped. */
  readonly useDeviceChanges: (ids: ReadonlySet<number>, changed: () => void) => void
  /** `changed` when the devices there are, or what they are called, changed. */
  readonly useStructureChanges: (changed: () => void) => void
  /** `changed` with the dashboard that changed, without an id when it is not said which. */
  readonly useDashboardsChanged: (changed: (id: string | undefined) => void) => void
}

export const DashboardHostContext = createContext<DashboardHost | null>(null)

export function useDashboardHost(): DashboardHost {
  const host = useContext(DashboardHostContext)
  if (!host) {
    throw new Error(
      'no DashboardHostContext above this component: the app gives it with its provider (AdminDashboardHost)',
    )
  }
  return host
}

export function useHubConnected(): boolean {
  const { subscribe, isConnected } = useDashboardHost().connection
  return useSyncExternalStore(subscribe, isConnected, isConnected)
}

/** Whether the person is looking: no read is repeated while they are not. */
export function useHostSeen(): boolean {
  const { subscribe, isSeen } = useDashboardHost().attention
  return useSyncExternalStore(subscribe, isSeen, isSeen)
}
