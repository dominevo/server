/**
 * What a remote key is CALLED and what it LOOKS like, for every role (D963),
 * shared by the admin UI and the viewer. A role is data on the wire; each
 * client resolves its name from `label` (English and Italian side by side) and
 * its glyph from `icon`, a lucide id from the shared icon catalogue — the
 * server sends an id, a client maps it to its own icon set.
 *
 * `legend` is text printed on the key INSTEAD of a glyph (a digit has no
 * pictogram): a client that can draw text shows it, one that cannot falls back
 * to `icon`.
 */
import type { Phrase } from '../i18n/phrase.js'
import type { CatalogLookup } from '../i18n/translation.js'
import { vocabTextFor } from '../device/cap-vocabulary/vocab-text.js'
import type { VocabIcon, VocabLocale } from '../device/cap-vocabulary/types.js'
import { customKeyOfRole, REMOTE_KNOWN_ROLES, type RemoteKnownRole } from './remote-roles.js'

export interface RemoteRoleVocabEntry {
  /** The role's name: `vocab:remoteRole.<role>` and its English (D1112). */
  readonly label: Phrase
  readonly icon: VocabIcon
  readonly legend?: string
}

function digit(n: string): RemoteRoleVocabEntry {
  return { label: { key: `vocab:remoteRole.digit_${n}`, en: n }, icon: 'hash', legend: n }
}

function colorKey(color: string, en: string): RemoteRoleVocabEntry {
  return { label: { key: `vocab:remoteRole.color_${color}`, en }, icon: 'circle' }
}

/** One entry per known role: the compiler refuses a role without one. */
export const REMOTE_ROLE_VOCABULARY: Readonly<Record<RemoteKnownRole, RemoteRoleVocabEntry>> = {
  power: {
    label: { key: 'vocab:remoteRole.power', en: 'Power' },
    icon: 'power',
  },
  power_on: {
    label: { key: 'vocab:remoteRole.power_on', en: 'Power on' },
    icon: 'power',
  },
  power_off: {
    label: { key: 'vocab:remoteRole.power_off', en: 'Power off' },
    icon: 'power-off',
  },
  volume_up: {
    label: { key: 'vocab:remoteRole.volume_up', en: 'Volume up' },
    icon: 'volume-2',
  },
  volume_down: {
    label: { key: 'vocab:remoteRole.volume_down', en: 'Volume down' },
    icon: 'volume-1',
  },
  mute: {
    label: { key: 'vocab:remoteRole.mute', en: 'Mute' },
    icon: 'volume-x',
  },
  channel_up: {
    label: { key: 'vocab:remoteRole.channel_up', en: 'Channel up' },
    icon: 'chevrons-up',
  },
  channel_down: {
    label: { key: 'vocab:remoteRole.channel_down', en: 'Channel down' },
    icon: 'chevrons-down',
  },
  up: { label: { key: 'vocab:remoteRole.up', en: 'Up' }, icon: 'chevron-up' },
  down: {
    label: { key: 'vocab:remoteRole.down', en: 'Down' },
    icon: 'chevron-down',
  },
  left: {
    label: { key: 'vocab:remoteRole.left', en: 'Left' },
    icon: 'chevron-left',
  },
  right: {
    label: { key: 'vocab:remoteRole.right', en: 'Right' },
    icon: 'chevron-right',
  },
  ok: { label: { key: 'vocab:remoteRole.ok', en: 'OK' }, icon: 'circle-dot' },
  back: {
    label: { key: 'vocab:remoteRole.back', en: 'Back' },
    icon: 'corner-up-left',
  },
  home: { label: { key: 'vocab:remoteRole.home', en: 'Home' }, icon: 'house' },
  menu: { label: { key: 'vocab:remoteRole.menu', en: 'Menu' }, icon: 'menu' },
  info: { label: { key: 'vocab:remoteRole.info', en: 'Info' }, icon: 'info' },
  guide: {
    label: { key: 'vocab:remoteRole.guide', en: 'Guide' },
    icon: 'book-open',
  },
  exit: {
    label: { key: 'vocab:remoteRole.exit', en: 'Exit' },
    icon: 'log-out',
  },
  input: {
    label: { key: 'vocab:remoteRole.input', en: 'Input' },
    icon: 'log-in',
  },
  play: { label: { key: 'vocab:remoteRole.play', en: 'Play' }, icon: 'play' },
  pause: {
    label: { key: 'vocab:remoteRole.pause', en: 'Pause' },
    icon: 'pause',
  },
  play_pause: {
    label: { key: 'vocab:remoteRole.play_pause', en: 'Play / pause' },
    icon: 'circle-play',
  },
  stop: { label: { key: 'vocab:remoteRole.stop', en: 'Stop' }, icon: 'square' },
  next: {
    label: { key: 'vocab:remoteRole.next', en: 'Next' },
    icon: 'skip-forward',
  },
  previous: {
    label: { key: 'vocab:remoteRole.previous', en: 'Previous' },
    icon: 'skip-back',
  },
  fast_forward: {
    label: { key: 'vocab:remoteRole.fast_forward', en: 'Fast forward' },
    icon: 'fast-forward',
  },
  rewind: {
    label: { key: 'vocab:remoteRole.rewind', en: 'Rewind' },
    icon: 'rewind',
  },
  color_red: colorKey('red', 'Red'),
  color_green: colorKey('green', 'Green'),
  color_yellow: colorKey('yellow', 'Yellow'),
  color_blue: colorKey('blue', 'Blue'),
  digit_0: digit('0'),
  digit_1: digit('1'),
  digit_2: digit('2'),
  digit_3: digit('3'),
  digit_4: digit('4'),
  digit_5: digit('5'),
  digit_6: digit('6'),
  digit_7: digit('7'),
  digit_8: digit('8'),
  digit_9: digit('9'),
  source_select: {
    label: { key: 'vocab:remoteRole.source_select', en: 'Sources' },
    icon: 'tv',
  },
}

/** The glyph of a `custom:<key>` role (an operator's own key) and of an unknown role. */
export const REMOTE_CUSTOM_ROLE_ICON: VocabIcon = 'circle'

/** A role with no label of its own: `custom:hdmi_1` → `hdmi 1`. */
function humanKey(role: string): string {
  return (customKeyOfRole(role) ?? role).replace(/_/g, ' ')
}

function isKnown(role: string): role is RemoteKnownRole {
  return (REMOTE_KNOWN_ROLES as readonly string[]).includes(role)
}

/** The glyph for any role; a custom or unknown role wears the fallback. */
export function remoteRoleIcon(role: string): VocabIcon {
  return isKnown(role) ? REMOTE_ROLE_VOCABULARY[role].icon : REMOTE_CUSTOM_ROLE_ICON
}

/** The printed legend of a role (a digit), or undefined when it has none. */
export function remoteRoleLegend(role: string): string | undefined {
  return isKnown(role) ? REMOTE_ROLE_VOCABULARY[role].legend : undefined
}

/**
 * The name of any role in `locale`; a custom role is named by its key. `lookup`
 * is where the `vocab` catalog comes from (default: the process-wide framework store).
 */
export function remoteRoleLabel(role: string, locale: VocabLocale, lookup?: CatalogLookup): string {
  return isKnown(role)
    ? vocabTextFor(locale, lookup).text(REMOTE_ROLE_VOCABULARY[role].label)
    : humanKey(role)
}
