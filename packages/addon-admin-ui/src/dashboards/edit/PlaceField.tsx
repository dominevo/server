/** Which place a weather widget is of. The dashboard keeps its id only, never its name. */
import { WEATHER_HOME_PLACE_ID, type WeatherPlace } from '@dominevo/types'
import { FormField, Select } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useWeatherPlaces } from '../data/use-weather'
import { textSetting } from '../widgets/widget-props'
import type { WidgetFieldsProps } from './WidgetFields'

const isHome = ({ kind }: WeatherPlace): boolean => kind === 'home'

export function PlaceField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const places = useWeatherPlaces()
  const value = textSetting(widget, 'placeId') ?? ''
  const known = (places.status === 'ok' ? places.data : []).filter((one) => !isHome(one))
  const labelOf = ({ name, owner }: WeatherPlace): string =>
    owner === 'mine' ? t('dashboards.weather.mine', { name }) : (name ?? '')
  const isUnknown = value !== '' && !known.some(({ id }) => id === value)
  // Until the hub answered nobody can say that it is of somebody else.
  const unknown = places.status === 'ok' ? 'dashboards.weather.notSeen' : 'dashboards.weather.kept'
  const label = t('dashboards.weather.place')
  const isUnread = places.status === 'failed' || places.status === 'denied'
  return (
    <FormField
      label={label}
      description={t(isUnread ? 'dashboards.weather.placesUnread' : 'dashboards.weather.placeHelp')}
    >
      <Select
        aria-label={label}
        value={value}
        // The home is what a widget without a place shows.
        onChange={({ target }) =>
          onChange('placeId', target.value === WEATHER_HOME_PLACE_ID ? '' : target.value)
        }
        options={[
          { value: '', label: t('dashboards.weather.home') },
          ...known.map((one) => ({ value: one.id, label: labelOf(one) })),
          ...(isUnknown ? [{ value, label: t(unknown) }] : []),
        ]}
      />
    </FormField>
  )
}
