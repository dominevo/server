/** Which room a widget is of. The dashboard keeps its id only, never its name nor its devices. */
import { FormField, Select } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useRooms } from '../data/rooms'
import { textSetting } from '../widgets/widget-props'
import type { WidgetFieldsProps } from './WidgetFields'

export function RoomField({ widget, callerId, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const { data, isError } = useRooms(callerId)
  const value = textSetting(widget, 'roomId') ?? ''
  const rooms = data?.locations.filter(({ deviceIds }) => deviceIds.length > 0) ?? []
  const isUnknown = !rooms.some(({ id }) => id === value)
  // Until the hub answered nobody can say that there is nothing to show.
  const unknown = data ? 'dashboards.room.nothing' : 'dashboards.room.kept'
  const label = t('dashboards.room.room')
  return (
    <FormField
      label={label}
      {...(isError && !data && { description: t('dashboards.room.roomsUnread') })}
    >
      <Select
        aria-label={label}
        value={value}
        onChange={({ target }) => onChange('roomId', target.value)}
        options={[
          ...(isUnknown ? [{ value, label: t(unknown) }] : []),
          ...rooms.map(({ id, name }) => ({ value: id, label: name })),
        ]}
      />
    </FormField>
  )
}
