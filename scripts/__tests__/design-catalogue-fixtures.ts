/**
 * A small dashboards folder in memory, read like the one of the admin UI. The specs of the per-push CI use
 * it: the real folder changes without `scripts/`, so a comparison with it belongs to `itRealTree`.
 */
import {
  OFFERS_FILE,
  REGISTRY_FILE,
  STYLES_FILE,
  type StyleRules,
} from '../design/catalogue/code-registry.js'

export const DASHBOARD_FILES: Readonly<Record<string, string>> = {
  [REGISTRY_FILE]: `export const CORE_WIDGETS = {
    clock: { component: Clock, sizes: [size(2, 1), size(4, 1)] },
    'device-tile': { component: Tile, sizes: [size(1, 1)] },
    energy: { component: Energy, sizes: [size(4, 2)] },
    'scene-button': { component: Scene, sizes: [size(2, 1)] },
  } as const satisfies Table`,
  [STYLES_FILE]: `export type StyleSubject = 'climate' | 'alarm' | 'scene' | 'energy'
    const STYLED_WIDGETS = new Set(['device-tile', 'energy'])`,
  [OFFERS_FILE]: `export const CORE_OFFERS = [
    { id: 'clock' }, { id: 'scene-button', placedOnly: true },
  ]`,
}

export const STYLE_RULES: StyleRules = {
  widgetIds: ['clock', 'device-tile', 'energy', 'scene-button'],
  ownKindOf: (widgetId) => (widgetId === 'energy' ? 'energy' : null),
  stylesOf: (subject) => (subject === 'energy' ? ['simple', 'chart'] : ['control']),
  sizesOf: (_subject, style, modes) =>
    style === 'control' && modes > 4 ? ['4x3'] : ['2x1', '2x2'],
}

/** The files above, with some of them in another text. */
export const readFrom =
  (changed: Readonly<Record<string, string>> = {}) =>
  (file: string): string => {
    const text = { ...DASHBOARD_FILES, ...changed }[file]
    if (text === undefined) throw new Error(`the fixture has no ${file}`)
    return text
  }
