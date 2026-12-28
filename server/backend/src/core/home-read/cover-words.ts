/** What a person calls each kind of cover. The kind of a device is the one it was declared with. */
import { DeviceRole } from '@dominevo/types'

const WINDOW_SHADE =
  'blind shutter roller venetian tapparella serranda persiana veneziana avvolgibile rollladen rollo jalousie'

/** "Tenda" is a curtain and an awning; "tenda da sole" is an awning. */
const COVER_WORDS: ReadonlyMap<string, readonly string[]> = new Map(
  [
    [DeviceRole.CoverBlind, WINDOW_SHADE] as const,
    [DeviceRole.CoverShutter, WINDOW_SHADE] as const,
    [DeviceRole.CoverCurtain, 'curtain drape tenda vorhang gardine'] as const,
    [DeviceRole.CoverAwning, 'awning tenda tendone sole markise'] as const,
    [DeviceRole.CoverGarage, 'garage garagedoor door porta portone serranda tor'] as const,
    [DeviceRole.CoverGate, 'gate cancello portone tor'] as const,
    [DeviceRole.CoverDoor, 'door porta portone tur'] as const,
    [DeviceRole.CoverWindow, 'window finestra fenster'] as const,
  ].map(([role, words]) => [role, words.split(' ')]),
)

/** For a cover of which nobody said the kind: any of them may be the word for it. */
const ANY_COVER =
  `${WINDOW_SHADE} curtain awning gate garagedoor tenda portone cancello vorhang tor`.split(' ')

/** What a kind is called to whoever is told about it. */
const KIND_NAMES: ReadonlyMap<string, string> = new Map<string, string>([
  [DeviceRole.CoverBlind, 'a blind'],
  [DeviceRole.CoverShutter, 'a shutter'],
  [DeviceRole.CoverCurtain, 'a curtain'],
  [DeviceRole.CoverAwning, 'an awning'],
  [DeviceRole.CoverGarage, 'a garage door'],
  [DeviceRole.CoverGate, 'a gate'],
  [DeviceRole.CoverDoor, 'a door'],
  [DeviceRole.CoverWindow, 'a window'],
])

export const coverKindName = (role: string): string => KIND_NAMES.get(role) ?? 'a cover'

/** The kinds that one of their words says. */
export const coverKindsOf = (isOne: (words: readonly string[]) => boolean): readonly string[] =>
  [...COVER_WORDS].filter(([, words]) => isOne(words)).map(([kind]) => kind)

/** Whether the role says what kind of cover it is. */
export const saysCoverKind = (role: string | null | undefined): role is string =>
  typeof role === 'string' && COVER_WORDS.has(role)

export const coverWordsOf = (role: string | null | undefined): readonly string[] =>
  (saysCoverKind(role) ? COVER_WORDS.get(role) : undefined) ?? ANY_COVER
