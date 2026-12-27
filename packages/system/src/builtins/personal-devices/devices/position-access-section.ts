/**
 * What a phone may do with its position, in plain words, on its page in the admin UI
 * (planning#1317). Read-only: only the phone can change it. A phone that never said it reads as
 * "not told yet", never as "off" (D315).
 */
import type {
  ConfigInfoField,
  ConfigSectionWithValues,
  PersonalDeviceKind,
  PersonalDevicePositionAccess,
} from '@dominevo/types'

const KEY_PREFIX = 'server:personalDevicesAddon.positionAccess'

/** The kinds that carry a position of their own; the others show the section only once they told. */
const REPORTING_KINDS: ReadonlySet<PersonalDeviceKind> = new Set(['phone', 'tablet'])

type Text = Pick<ConfigInfoField, 'content' | 'contentKey' | 'variant'>

const UNKNOWN: Text = {
  content: 'Not known yet. The phone has not told the hub; a recent version of the app will.',
  contentKey: `${KEY_PREFIX}.unknown`,
  variant: 'info',
}

const IN_BACKGROUND: Text = {
  content: 'On. The phone sends its position even when the app is closed.',
  contentKey: `${KEY_PREFIX}.on`,
  variant: 'success',
}

/** Why the position does not come in the background, by what the phone allows the app. */
const NOT_IN_BACKGROUND: Readonly<Record<PersonalDevicePositionAccess['permission'], Text>> = {
  always: {
    content:
      'Off. The phone allows it, but the app is not sending its position in the background: check it in the app settings.',
    contentKey: `${KEY_PREFIX}.offInApp`,
    variant: 'warning',
  },
  'when-in-use': {
    content:
      'Off. The phone shares its position only while the app is open. In the phone settings, set Location to "Always" for the app.',
    contentKey: `${KEY_PREFIX}.whenInUse`,
    variant: 'warning',
  },
  denied: {
    content:
      'Off. The phone does not let the app use its position. Allow it in the phone settings.',
    contentKey: `${KEY_PREFIX}.denied`,
    variant: 'warning',
  },
  'not-determined': {
    content: 'Off. The app has not asked for the position yet: open it on the phone and allow it.',
    contentKey: `${KEY_PREFIX}.notDetermined`,
    variant: 'warning',
  },
}

/** The phone allows it, the person does not send it: no phone setting would change that. */
const NOT_SENT: Text = {
  content: 'Off. The person chose not to send the position from this phone.',
  contentKey: `${KEY_PREFIX}.notSent`,
  variant: 'info',
}

const APPROXIMATE: ConfigInfoField = {
  type: 'info',
  key: 'positionPrecise',
  label: 'Precise position',
  labelKey: `${KEY_PREFIX}.preciseLabel`,
  content:
    'Off. The phone gives the app only an approximate position, which can be kilometres away.',
  contentKey: `${KEY_PREFIX}.approximate`,
  variant: 'warning',
}

function backgroundText(access: PersonalDevicePositionAccess | null): Text {
  if (access === null) return UNKNOWN
  const allowed = access.permission === 'always' || access.permission === 'when-in-use'
  if (allowed && access.sent === false) return NOT_SENT
  return access.background ? IN_BACKGROUND : NOT_IN_BACKGROUND[access.permission]
}

export function positionAccessSections(
  kind: PersonalDeviceKind,
  access: PersonalDevicePositionAccess | null,
): ConfigSectionWithValues[] {
  if (access === null && !REPORTING_KINDS.has(kind)) return []
  return [
    {
      id: 'personal-device-position-access',
      title: 'Position reported by the phone',
      titleKey: `${KEY_PREFIX}.title`,
      tab: 'general',
      fields: [
        {
          type: 'info',
          key: 'positionBackground',
          label: 'Position in the background',
          labelKey: `${KEY_PREFIX}.backgroundLabel`,
          ...backgroundText(access),
        },
        ...(access?.precise === false ? [APPROXIMATE] : []),
      ],
    },
  ]
}
