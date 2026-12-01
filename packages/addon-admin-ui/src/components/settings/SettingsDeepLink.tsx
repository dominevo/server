/**
 * Mounted once in the admin shell: follows `?section=<id>&field=<key>` on whatever page the
 * operator landed on (a global-search hit on a setting, a link from a step panel) and brings the
 * section or field into view (`useScrollToSetting`). Renders nothing.
 */
import { useLocation, useSearchParams } from 'react-router-dom'
import { useScrollToSetting } from '../../hooks/use-scroll-to-setting'
import { LEGACY_SECTION_ALIASES } from '../pipeline/tabs/cluster-settings-sections'

export const SETTINGS_SECTION_PARAM = 'section'
export const SETTINGS_FIELD_PARAM = 'field'

export function SettingsDeepLink(): null {
  const [params] = useSearchParams()
  const location = useLocation()
  useScrollToSetting(
    {
      section: params.get(SETTINGS_SECTION_PARAM),
      field: params.get(SETTINGS_FIELD_PARAM),
      aliases: LEGACY_SECTION_ALIASES,
    },
    location.key,
  )
  return null
}
