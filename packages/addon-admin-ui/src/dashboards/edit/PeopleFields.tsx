/** Whom a widget of people is of, and which place is their home. */
import { DASHBOARD_BOUNDS } from '@dominevo/types/client'
import {
  DeviceScopeList,
  FormField,
  fleetViewOf,
  Select,
  useDeviceManagerListAll,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { homePlaceIdOf, saysPresence, usePlaces } from '../data/people'
import type { WidgetFieldsProps } from './WidgetFields'

const MOST = DASHBOARD_BOUNDS.devicesPerWidget

export interface PeopleFieldProps {
  readonly value: readonly number[]
  readonly onChange: (deviceIds: number[]) => void
  /** In the place of what a widget says: that none chosen is all of them, also who comes later. */
  readonly help?: string
  /** The most of them; a widget holds more than a chip. */
  readonly most?: number
}

export function PeopleField({ value, onChange, help, most = MOST }: PeopleFieldProps): ReactNode {
  const { t } = useTranslation()
  // The hub answers with the devices the person may see, and no other.
  const query = useDeviceManagerListAll({ projection: 'slim' })
  const fleet = fleetViewOf(query)
  return (
    <FormField
      label={t('dashboards.people.people')}
      description={help ?? t('dashboards.people.allHelp')}
    >
      <DeviceScopeList
        devices={(query.data ?? []).filter(saysPresence)}
        listState={fleet.state}
        fleet={fleet}
        value={value}
        onChange={(ids) => onChange(ids.slice(0, most))}
      />
    </FormField>
  )
}

export function HomePlaceField({ widget, callerId, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const { data, isError } = usePlaces(callerId)
  const value = homePlaceIdOf(widget) ?? ''
  const isUnknown = value !== '' && !data?.some(({ id }) => id === value)
  const label = t('dashboards.people.homePlace')
  const unknown = data ? 'dashboards.people.placeGone' : 'dashboards.people.placeKept'
  return (
    <FormField
      label={label}
      description={t(
        isError && !data ? 'dashboards.people.placesUnread' : 'dashboards.people.homePlaceHelp',
      )}
    >
      <Select
        aria-label={label}
        value={value}
        onChange={({ target }) => onChange('homePlaceId', target.value)}
        options={[
          { value: '', label: t('dashboards.people.homeByName') },
          ...(data ?? []).map(({ id, name }) => ({ value: id, label: name })),
          ...(isUnknown ? [{ value, label: t(unknown) }] : []),
        ]}
      />
    </FormField>
  )
}
