/**
 * ONE dictionary of human labels for the state words the rule editors show
 * (R7, D690).
 *
 * A device-state gate offers the words the engine compares against —
 * `armed_away`, `not_home`, `unlocking` — and both rule editors printed them
 * verbatim. The words are the WIRE vocabulary and must stay what they are (a
 * rule stores them); what the operator reads is a label, and two editors that
 * each translate on their own are two editors that disagree. Both the admin UI
 * and the viewer resolve through {@link stateLabel}.
 *
 * Keys are the raw values themselves, flat: the vocabularies are disjoint where
 * they differ and agree where they overlap (`open` is the same word on a cover
 * and on a contact). An OPEN vocabulary (a presence zone the operator named,
 * a cover state a new integration invents) falls back to the raw word — never
 * an exception, never an empty chip.
 *
 * Covered, and held to their sources by the spec: the alarm panel's states,
 * the cover's, the lock's, the boolean readers' words
 * (`DEVICE_STATE_READERS`), presence's canonical `home`/`not_home`, and the
 * scene gate's verdicts and read modes.
 */

import { humanizeId } from './humanize-id.js'
import type { Phrase } from './phrase.js'
import type { CatalogLookup } from './translation.js'
import { vocabTextFor } from '../device/cap-vocabulary/vocab-text.js'
import type { VocabLocale } from '../device/cap-vocabulary/types.js'

/** A label: its catalog key (`vocab:state.<word>`) and its English (D1112). */
export type StateLabel = Phrase

/** The locales a state label can be read in. */
export type StateLabelLocale = VocabLocale

/** Every key the dictionary answers for, in a stable order. */
export const STATE_LABEL_KEYS = [
  // alarm-panel (`AlarmStateSchema`)
  'disarmed',
  'armed_home',
  'armed_away',
  'armed_night',
  'armed_vacation',
  'armed_custom_bypass',
  'arming',
  'disarming',
  'pending',
  'triggered',
  // cover (`CoverStateSchema`) + contact (`open`/`closed`)
  'open',
  'opening',
  'closing',
  'closed',
  'stopped',
  // lock-control (`LockStateSchema`)
  'locked',
  'unlocked',
  'locking',
  'unlocking',
  'jammed',
  'door-open',
  // switch / binary
  'on',
  'off',
  // presence (HA canonical)
  'home',
  'not_home',
  // scene gate: verdicts (`SceneVerdictSchema`) and read modes (`emit`)
  'matched',
  'diverged',
  'unknown',
  'latched',
  'live',
] as const

/** A key {@link STATE_LABELS} answers for. */
export type StateLabelKey = (typeof STATE_LABEL_KEYS)[number]

export const STATE_LABELS: Readonly<Record<StateLabelKey, StateLabel>> = {
  disarmed: { key: 'vocab:state.disarmed', en: 'Disarmed' },
  armed_home: { key: 'vocab:state.armed_home', en: 'Armed (home)' },
  armed_away: { key: 'vocab:state.armed_away', en: 'Armed (away)' },
  armed_night: { key: 'vocab:state.armed_night', en: 'Armed (night)' },
  armed_vacation: { key: 'vocab:state.armed_vacation', en: 'Armed (vacation)' },
  armed_custom_bypass: {
    key: 'vocab:state.armed_custom_bypass',
    en: 'Armed (custom)',
  },
  arming: { key: 'vocab:state.arming', en: 'Arming' },
  disarming: { key: 'vocab:state.disarming', en: 'Disarming' },
  pending: { key: 'vocab:state.pending', en: 'Pending (entry delay)' },
  triggered: { key: 'vocab:state.triggered', en: 'Triggered' },
  open: { key: 'vocab:state.open', en: 'Open' },
  opening: { key: 'vocab:state.opening', en: 'Opening' },
  closing: { key: 'vocab:state.closing', en: 'Closing' },
  closed: { key: 'vocab:state.closed', en: 'Closed' },
  stopped: { key: 'vocab:state.stopped', en: 'Stopped' },
  locked: { key: 'vocab:state.locked', en: 'Locked' },
  unlocked: { key: 'vocab:state.unlocked', en: 'Unlocked' },
  locking: { key: 'vocab:state.locking', en: 'Locking' },
  unlocking: { key: 'vocab:state.unlocking', en: 'Unlocking' },
  jammed: { key: 'vocab:state.jammed', en: 'Jammed' },
  'door-open': { key: 'vocab:state.door-open', en: 'Door open' },
  on: { key: 'vocab:state.on', en: 'On' },
  off: { key: 'vocab:state.off', en: 'Off' },
  home: { key: 'vocab:state.home', en: 'Home' },
  not_home: { key: 'vocab:state.not_home', en: 'Away' },
  matched: { key: 'vocab:state.matched', en: 'Matched (as captured)' },
  diverged: { key: 'vocab:state.diverged', en: 'Diverged (changed)' },
  unknown: { key: 'vocab:state.unknown', en: 'Cannot judge' },
  latched: { key: 'vocab:state.latched', en: 'Latched' },
  live: { key: 'vocab:state.live', en: 'Live' },
}

const KEY_SET: ReadonlySet<string> = new Set(STATE_LABEL_KEYS)

/** Is `key` one the dictionary answers for? An own key only — never `toString`. */
export function isStateLabelKey(key: string): key is StateLabelKey {
  return KEY_SET.has(key)
}

/**
 * The human label of a state word in `locale`, or the word itself when the
 * dictionary does not know it. Never throws. `lookup` is where the `vocab`
 * catalog comes from; a hub or forked-addon caller passes its own, the default
 * is the process-wide framework store.
 */
export function stateLabel(key: string, locale: StateLabelLocale, lookup?: CatalogLookup): string {
  return isStateLabelKey(key)
    ? vocabTextFor(locale, lookup).text(STATE_LABELS[key])
    : humanizeId(key)
}
