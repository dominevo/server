/**
 * ONE dictionary of human labels for event kinds (detection macros/subs,
 * sensors, audio macros, …) — the same vocabulary the viewer filters and the
 * notification centre speak (R7).
 *
 * Wire ids stay raw (`cat`, `animal`, `audio-dog`). What a human reads is a
 * label, and a surface that translates on its own is a surface that disagrees
 * with the next one. Admin UI, viewer and NC resolve through {@link eventKindLabel}.
 *
 * Keys match {@link EVENT_TAXONOMY}. An OPEN kind (a custom model class) falls
 * back to the raw word — never an exception, never an empty chip.
 */

import { humanizeId } from './humanize-id.js'
import type { Phrase } from './phrase.js'
import type { CatalogLookup } from './translation.js'
import { vocabTextFor } from '../device/cap-vocabulary/vocab-text.js'
import type { VocabLocale } from '../device/cap-vocabulary/types.js'

/** A label: its catalog key (`vocab:eventKind.<kind>`) and its English (D1112). */
export type EventKindLabel = Phrase

/** The locales an event-kind label can be read in. */
export type EventKindLabelLocale = VocabLocale

/**
 * Every kind the dictionary answers for. Order is stable; the set is held to
 * {@link EVENT_TAXONOMY} by the spec.
 */
export const EVENT_KIND_LABEL_KEYS = [
  // macros
  'motion',
  'audio',
  'person',
  'vehicle',
  'animal',
  'package',
  'sensor',
  'control',
  // detection subs (vehicle / animal — reverse of COCO_TO_MACRO)
  'car',
  'truck',
  'bus',
  'motorcycle',
  'bicycle',
  'airplane',
  'boat',
  'train',
  'bird',
  'cat',
  'dog',
  'horse',
  'sheep',
  'cow',
  'elephant',
  'bear',
  'zebra',
  'giraffe',
  // package event types
  'package-delivered',
  'package-picked-up',
  // sensor subs
  'contact',
  'motion-sensor',
  'smoke',
  'flood',
  'gas',
  'carbon-monoxide',
  'vibration',
  'tamper',
  'presence',
  'enum-sensor',
  'device-event',
  // control subs
  'lock',
  'cover',
  'switch',
  'siren',
  'button',
  'doorbell',
  'appliance-cycle',
  // audio subs (`audio-<id>` — AUDIO_MACRO_LABELS)
  'audio-speech',
  'audio-scream',
  'audio-crying',
  'audio-laughter',
  'audio-music',
  'audio-dog',
  'audio-cat',
  'audio-bird',
  'audio-animal',
  'audio-alarm',
  'audio-doorbell',
  'audio-glass_breaking',
  'audio-gunshot',
  'audio-vehicle',
  'audio-siren',
  'audio-fire',
  'audio-water',
  'audio-wind',
  'audio-door',
  'audio-footsteps',
  'audio-crowd',
  'audio-telephone',
  'audio-engine',
  'audio-tools',
  'audio-silence',
] as const

/** A key {@link EVENT_KIND_LABELS} answers for. */
export type EventKindLabelKey = (typeof EVENT_KIND_LABEL_KEYS)[number]

export const EVENT_KIND_LABELS: Readonly<Record<EventKindLabelKey, EventKindLabel>> = {
  motion: { key: 'vocab:eventKind.motion', en: 'Motion' },
  audio: { key: 'vocab:eventKind.audio', en: 'Audio' },
  person: { key: 'vocab:eventKind.person', en: 'Person' },
  vehicle: { key: 'vocab:eventKind.vehicle', en: 'Vehicle' },
  animal: { key: 'vocab:eventKind.animal', en: 'Animal' },
  package: { key: 'vocab:eventKind.package', en: 'Package' },
  sensor: { key: 'vocab:eventKind.sensor', en: 'Sensor' },
  control: { key: 'vocab:eventKind.control', en: 'Control' },
  car: { key: 'vocab:eventKind.car', en: 'Car' },
  truck: { key: 'vocab:eventKind.truck', en: 'Truck' },
  bus: { key: 'vocab:eventKind.bus', en: 'Bus' },
  motorcycle: { key: 'vocab:eventKind.motorcycle', en: 'Motorcycle' },
  bicycle: { key: 'vocab:eventKind.bicycle', en: 'Bicycle' },
  airplane: { key: 'vocab:eventKind.airplane', en: 'Airplane' },
  boat: { key: 'vocab:eventKind.boat', en: 'Boat' },
  train: { key: 'vocab:eventKind.train', en: 'Train' },
  bird: { key: 'vocab:eventKind.bird', en: 'Bird' },
  cat: { key: 'vocab:eventKind.cat', en: 'Cat' },
  dog: { key: 'vocab:eventKind.dog', en: 'Dog' },
  horse: { key: 'vocab:eventKind.horse', en: 'Horse' },
  sheep: { key: 'vocab:eventKind.sheep', en: 'Sheep' },
  cow: { key: 'vocab:eventKind.cow', en: 'Cow' },
  elephant: { key: 'vocab:eventKind.elephant', en: 'Elephant' },
  bear: { key: 'vocab:eventKind.bear', en: 'Bear' },
  zebra: { key: 'vocab:eventKind.zebra', en: 'Zebra' },
  giraffe: { key: 'vocab:eventKind.giraffe', en: 'Giraffe' },
  'package-delivered': {
    key: 'vocab:eventKind.package-delivered',
    en: 'Package delivered',
  },
  'package-picked-up': {
    key: 'vocab:eventKind.package-picked-up',
    en: 'Package picked up',
  },
  contact: { key: 'vocab:eventKind.contact', en: 'Contact' },
  'motion-sensor': {
    key: 'vocab:eventKind.motion-sensor',
    en: 'Motion sensor',
  },
  smoke: { key: 'vocab:eventKind.smoke', en: 'Smoke' },
  flood: { key: 'vocab:eventKind.flood', en: 'Water leak' },
  gas: { key: 'vocab:eventKind.gas', en: 'Gas' },
  'carbon-monoxide': {
    key: 'vocab:eventKind.carbon-monoxide',
    en: 'Carbon monoxide',
  },
  vibration: { key: 'vocab:eventKind.vibration', en: 'Vibration' },
  tamper: { key: 'vocab:eventKind.tamper', en: 'Tamper' },
  presence: { key: 'vocab:eventKind.presence', en: 'Presence' },
  'enum-sensor': { key: 'vocab:eventKind.enum-sensor', en: 'Sensor state' },
  'device-event': { key: 'vocab:eventKind.device-event', en: 'Device event' },
  lock: { key: 'vocab:eventKind.lock', en: 'Lock' },
  cover: { key: 'vocab:eventKind.cover', en: 'Cover' },
  switch: { key: 'vocab:eventKind.switch', en: 'Switch' },
  siren: { key: 'vocab:eventKind.siren', en: 'Siren' },
  button: { key: 'vocab:eventKind.button', en: 'Button' },
  doorbell: { key: 'vocab:eventKind.doorbell', en: 'Doorbell' },
  'appliance-cycle': {
    key: 'vocab:eventKind.appliance-cycle',
    en: 'Appliance cycle',
  },
  // EN matches AUDIO_MACRO_LABELS.name (and therefore EVENT_TAXONOMY.label).
  'audio-speech': { key: 'vocab:eventKind.audio-speech', en: 'Speech' },
  'audio-scream': { key: 'vocab:eventKind.audio-scream', en: 'Scream / Shout' },
  'audio-crying': { key: 'vocab:eventKind.audio-crying', en: 'Crying / Baby' },
  'audio-laughter': { key: 'vocab:eventKind.audio-laughter', en: 'Laughter' },
  'audio-music': { key: 'vocab:eventKind.audio-music', en: 'Music' },
  'audio-dog': { key: 'vocab:eventKind.audio-dog', en: 'Dog' },
  'audio-cat': { key: 'vocab:eventKind.audio-cat', en: 'Cat' },
  'audio-bird': { key: 'vocab:eventKind.audio-bird', en: 'Bird' },
  'audio-animal': { key: 'vocab:eventKind.audio-animal', en: 'Animal (other)' },
  'audio-alarm': { key: 'vocab:eventKind.audio-alarm', en: 'Alarm / Siren' },
  'audio-doorbell': {
    key: 'vocab:eventKind.audio-doorbell',
    en: 'Doorbell / Knock',
  },
  'audio-glass_breaking': {
    key: 'vocab:eventKind.audio-glass_breaking',
    en: 'Glass Breaking',
  },
  'audio-gunshot': {
    key: 'vocab:eventKind.audio-gunshot',
    en: 'Gunshot / Explosion',
  },
  'audio-vehicle': { key: 'vocab:eventKind.audio-vehicle', en: 'Vehicle' },
  'audio-siren': { key: 'vocab:eventKind.audio-siren', en: 'Emergency Siren' },
  'audio-fire': { key: 'vocab:eventKind.audio-fire', en: 'Fire / Smoke' },
  'audio-water': { key: 'vocab:eventKind.audio-water', en: 'Water' },
  'audio-wind': { key: 'vocab:eventKind.audio-wind', en: 'Wind / Weather' },
  'audio-door': { key: 'vocab:eventKind.audio-door', en: 'Door' },
  'audio-footsteps': {
    key: 'vocab:eventKind.audio-footsteps',
    en: 'Footsteps',
  },
  'audio-crowd': { key: 'vocab:eventKind.audio-crowd', en: 'Crowd / Chatter' },
  'audio-telephone': {
    key: 'vocab:eventKind.audio-telephone',
    en: 'Telephone',
  },
  'audio-engine': { key: 'vocab:eventKind.audio-engine', en: 'Engine / Motor' },
  'audio-tools': {
    key: 'vocab:eventKind.audio-tools',
    en: 'Tools / Construction',
  },
  'audio-silence': { key: 'vocab:eventKind.audio-silence', en: 'Silence' },
}

const KEY_SET: ReadonlySet<string> = new Set(EVENT_KIND_LABEL_KEYS)

/** Is `key` one the dictionary answers for? An own key only — never `toString`. */
export function isEventKindLabelKey(key: string): key is EventKindLabelKey {
  return KEY_SET.has(key)
}

/**
 * The human label of an event kind in `locale`, or the word itself when the
 * dictionary does not know it. Never throws. Case/whitespace normalised so a
 * pipeline that emitted `Cat` still finds `cat`. `lookup` is where the `vocab`
 * catalog comes from: the hub and a forked addon pass the delivery language's
 * (`frameworkCatalogLookup(lang)`), the default is the process-wide framework store.
 */
export function eventKindLabel(
  kind: string,
  locale: EventKindLabelLocale,
  lookup?: CatalogLookup,
): string {
  const key = kind.trim().toLowerCase()
  return isEventKindLabelKey(key)
    ? vocabTextFor(locale, lookup).text(EVENT_KIND_LABELS[key])
    : humanizeId(kind)
}
