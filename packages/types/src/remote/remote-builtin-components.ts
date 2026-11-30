/**
 * The built-in palette of remote layout components (D973): what the template
 * editor's "Add component" offers before any addon contributes more. The
 * core-blocks builtin serves this list through the `remote-layout-components`
 * cap; the built-in layout presets are composed from the same entries with
 * `insertComponent`, so a preset and a hand-built layout use one vocabulary.
 *
 * Roles are the existing remote roles; where the vocabulary has no word
 * (a generic minus / plus, a colour key, an app slot) the key is `custom:<key>`.
 * Printed legends are data, not interface strings, so they are not translated.
 *
 * The palette's names are English here; the other languages are the `vocab`
 * catalog (`remoteComponent.<id>`, D1112). The wire carries `nameI18n`, filled
 * by {@link localizedBuiltinRemoteComponents} in the language of each catalog.
 */
import { phraseText, type Phrase } from '../i18n/phrase.js'
import type { Locale } from '../i18n/locales.js'
import type { CatalogLookup } from '../i18n/translation.js'
import type { RemoteComponentButton, RemoteLayoutComponent } from './remote-components.js'

type ButtonInit = Pick<RemoteComponentButton, 'role'> &
  Partial<Omit<RemoteComponentButton, 'idSuffix' | 'row' | 'col' | 'role'>>

const btn = (
  idSuffix: string,
  row: number,
  col: number,
  init: ButtonInit,
): RemoteComponentButton => ({
  idSuffix,
  row,
  col,
  rowSpan: 1,
  colSpan: 1,
  ...init,
})

function rocker(
  id: string,
  name: string,
  frame: 'rocker-v' | 'rocker-h',
  title: string | null,
  buttons: RemoteComponentButton[],
  size: { rows: number; cols: number },
): RemoteLayoutComponent {
  return {
    id,
    name,
    icon: frame === 'rocker-v' ? 'chevrons-up-down' : 'chevrons-left-right',
    category: id.includes('channel') || id.includes('volume') ? 'volume' : 'navigation',
    size,
    group: title === null ? { frame } : { frame, title },
    buttons,
  }
}

export const BUILTIN_REMOTE_COMPONENTS: readonly RemoteLayoutComponent[] = [
  {
    id: 'core:power',
    name: 'Power',
    icon: 'power',
    category: 'power',
    size: { rows: 1, cols: 1 },
    group: null,
    buttons: [btn('power', 0, 0, { role: 'power', shape: 'round', tone: 'danger' })],
  },
  {
    id: 'core:dpad',
    name: 'D-pad with OK',
    icon: 'gamepad-2',
    category: 'navigation',
    size: { rows: 3, cols: 3 },
    group: { frame: 'dpad' },
    buttons: [
      btn('up', 0, 1, { role: 'up', icon: 'chevron-up' }),
      btn('left', 1, 0, { role: 'left', icon: 'chevron-left' }),
      btn('ok', 1, 1, { role: 'ok', shape: 'round', tone: 'accent' }),
      btn('right', 1, 2, { role: 'right', icon: 'chevron-right' }),
      btn('down', 2, 1, { role: 'down', icon: 'chevron-down' }),
    ],
  },
  rocker(
    'core:rocker-volume-v',
    'Volume rocker',
    'rocker-v',
    'VOL',
    [
      btn('up', 0, 0, { role: 'volume_up', icon: 'plus', shape: 'pill' }),
      btn('down', 1, 0, { role: 'volume_down', icon: 'minus', shape: 'pill' }),
    ],
    { rows: 2, cols: 1 },
  ),
  rocker(
    'core:rocker-channel-v',
    'Channel rocker',
    'rocker-v',
    'CH',
    [
      btn('up', 0, 0, {
        role: 'channel_up',
        icon: 'chevron-up',
        shape: 'pill',
      }),
      btn('down', 1, 0, {
        role: 'channel_down',
        icon: 'chevron-down',
        shape: 'pill',
      }),
    ],
    { rows: 2, cols: 1 },
  ),
  rocker(
    'core:rocker-h',
    'Minus / plus rocker',
    'rocker-h',
    null,
    [
      btn('minus', 0, 0, {
        role: 'custom:minus',
        label: 'Minus',
        icon: 'minus',
        shape: 'pill',
      }),
      btn('plus', 0, 1, {
        role: 'custom:plus',
        label: 'Plus',
        icon: 'plus',
        shape: 'pill',
      }),
    ],
    { rows: 1, cols: 2 },
  ),
  {
    id: 'core:keypad',
    name: 'Numeric keypad',
    icon: 'grid-3x3',
    category: 'numbers',
    size: { rows: 4, cols: 3 },
    group: { frame: 'keypad' },
    buttons: [
      ...Array.from({ length: 9 }, (_, i) =>
        btn(`d${i + 1}`, Math.floor(i / 3), i % 3, { role: `digit_${i + 1}` }),
      ),
      btn('d0', 3, 1, { role: 'digit_0' }),
    ],
  },
  {
    id: 'core:colour-keys',
    name: 'Colour keys',
    icon: 'palette',
    category: 'colour',
    size: { rows: 1, cols: 4 },
    group: null,
    buttons: [
      btn('red', 0, 0, { role: 'custom:color_red', label: 'Red', tone: 'red' }),
      btn('green', 0, 1, {
        role: 'custom:color_green',
        label: 'Green',
        tone: 'green',
      }),
      btn('yellow', 0, 2, {
        role: 'custom:color_yellow',
        label: 'Yellow',
        tone: 'yellow',
      }),
      btn('blue', 0, 3, {
        role: 'custom:color_blue',
        label: 'Blue',
        tone: 'blue',
      }),
    ],
  },
  {
    id: 'core:media-transport',
    name: 'Media transport',
    icon: 'play',
    category: 'media',
    size: { rows: 1, cols: 5 },
    group: null,
    buttons: [
      btn('rewind', 0, 0, { role: 'rewind', icon: 'rewind' }),
      btn('play', 0, 1, { role: 'play', icon: 'play' }),
      btn('pause', 0, 2, { role: 'pause', icon: 'pause' }),
      btn('forward', 0, 3, { role: 'fast_forward', icon: 'fast-forward' }),
      btn('stop', 0, 4, { role: 'stop', icon: 'square' }),
    ],
  },
  {
    id: 'core:apps-row',
    name: 'App row',
    icon: 'app-window',
    category: 'apps',
    size: { rows: 1, cols: 4 },
    group: null,
    buttons: [1, 2, 3, 4].map((n) => btn(`app${n}`, 0, n - 1, { role: `custom:app_slot_${n}` })),
  },
  {
    id: 'core:back-home-menu',
    name: 'Back, Home, Menu',
    icon: 'house',
    category: 'navigation',
    size: { rows: 1, cols: 3 },
    group: null,
    buttons: [
      btn('back', 0, 0, { role: 'back' }),
      btn('home', 0, 1, { role: 'home' }),
      btn('menu', 0, 2, { role: 'menu' }),
    ],
  },
  {
    id: 'core:section-divider',
    name: 'Section divider',
    icon: 'separator-horizontal',
    category: 'layout',
    size: { rows: 1, cols: 1 },
    group: { frame: 'divider', title: 'Section' },
    buttons: [],
  },
  {
    id: 'core:panel',
    name: 'Titled panel',
    icon: 'panel-top',
    category: 'layout',
    size: { rows: 2, cols: 3 },
    group: { frame: 'panel', title: 'Panel' },
    buttons: [],
  },
]

/** A built-in component by id (the presets compose from these). */
export function builtinRemoteComponent(id: string): RemoteLayoutComponent {
  const found = BUILTIN_REMOTE_COMPONENTS.find((component) => component.id === id)
  if (found === undefined) throw new Error(`no built-in remote component "${id}"`)
  return found
}

/** The catalog phrase of a built-in component's name, keyed by component id. */
export const BUILTIN_REMOTE_COMPONENT_NAMES: Readonly<Record<string, Phrase>> = Object.fromEntries(
  BUILTIN_REMOTE_COMPONENTS.map((component) => [
    component.id,
    {
      key: `vocab:remoteComponent.${component.id.slice('core:'.length)}`,
      en: component.name,
    },
  ]),
)

/** Where a language of `nameI18n` is read from: the catalog of that locale. */
export type RemoteComponentNameLookups = (locale: Locale) => CatalogLookup

/**
 * The palette as the `remote-layout-components` cap serves it: every built-in
 * with its name in both wire languages (the wire stays `{ en, it }`), each read
 * from the catalog `lookups` returns for that locale.
 * The hub passes `frameworkCatalogLookup(lang)`, never a default store.
 */
export function localizedBuiltinRemoteComponents(
  lookups: RemoteComponentNameLookups,
): RemoteLayoutComponent[] {
  return BUILTIN_REMOTE_COMPONENTS.map((component) => {
    const phrase = BUILTIN_REMOTE_COMPONENT_NAMES[component.id]
    if (phrase === undefined) return component
    const { id, name, ...rest } = component
    return {
      id,
      name,
      nameI18n: {
        en: phraseText(phrase, lookups('en')),
        it: phraseText(phrase, lookups('it')),
      },
      ...rest,
    }
  })
}
