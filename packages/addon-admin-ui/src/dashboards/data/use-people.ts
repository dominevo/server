/** Who a rule can name: everybody on the hub for an admin, the people of the dashboard for the others. */
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DashboardPerson } from './port'
import { useDashboardsPort } from './use-dashboards'

export interface NamedPerson {
  readonly id: string
  readonly name: string
}

export interface People {
  /** Only an `answered` list says that somebody is not there. */
  readonly state: 'pending' | 'failed' | 'answered'
  readonly people: readonly NamedPerson[]
}

export interface PeopleOptions {
  readonly callerId: string
  readonly dashboardId: string
  readonly isAdmin: boolean
  readonly enabled: boolean
}

export function usePeople(options: PeopleOptions): People {
  const { callerId, dashboardId, isAdmin, enabled } = options
  const port = useDashboardsPort()
  const { t } = useTranslation()
  const { data, isError } = useQuery({
    queryKey: ['dashboards', callerId, 'people', isAdmin ? 'all' : dashboardId],
    queryFn: async (): Promise<readonly DashboardPerson[]> => {
      if (isAdmin) return port.listEverybody()
      const answer = await port.listPeople(dashboardId)
      if (answer.status !== 'ok') throw new Error('the people of this dashboard are not for us')
      return answer.people
    },
    enabled,
    networkMode: 'always',
  })
  return useMemo(() => {
    const nameOf = ({ displayName, isOwner }: DashboardPerson): string =>
      displayName ?? t(isOwner ? 'dashboards.people.owner' : 'dashboards.people.nameless')
    const people = (data ?? [])
      .map((person) => ({ id: person.userId, name: nameOf(person) }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
    return { state: data ? 'answered' : isError ? 'failed' : 'pending', people }
  }, [data, isError, t])
}
