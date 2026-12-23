/**
 * The hero model, projected to a {@link DeviceDetail}: the facts, badges and every row the
 * caller may use, with their controls. A part the model gates (`gated`) is not drawn, as for a
 * tile. Pure: selects from the model, computes nothing the model did not already say.
 */
import type { Phrase } from '../../i18n/phrase.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import type { Draft } from '../hero/hero-draft.js'
import type { HeroControl, HeroModel } from '../hero/hero-model.js'
import type { DeviceDetail, DetailControl } from './detail-schema.js'
import { detailOscillationOf } from './oscillation-view.js'
import { resolveTileText } from './project-device-tile.js'
import type { DeviceTile } from './tile-schema.js'

type Resolve = (p: Phrase) => ReturnType<typeof resolveTileText>

function controlOf(control: Draft<HeroControl>, t: Resolve): DetailControl {
  switch (control.kind) {
    case 'action':
      return {
        kind: 'action',
        id: control.action.id,
        label: t(control.action.label),
        icon: control.action.icon,
        emphasis: control.action.emphasis,
        confirm: control.action.confirm,
      }
    case 'toggle':
      return { kind: 'toggle', id: control.id, label: t(control.label), on: control.on }
    case 'slider':
      return {
        kind: 'slider',
        id: control.id,
        label: t(control.label),
        value: control.value,
        min: control.min,
        max: control.max,
        step: control.step,
        unit: control.unit,
      }
    case 'picker':
      return {
        kind: 'picker',
        id: control.id,
        label: t(control.label),
        current: control.current,
        options: control.options.map((value) => {
          const named = control.optionLabels?.[value]
          return {
            value,
            label: named === undefined ? { key: '', params: {}, text: value } : t(named),
          }
        }),
      }
    case 'number':
      return {
        kind: 'number',
        id: control.id,
        label: t(control.label),
        value: control.value,
        step: control.step,
        unit: control.unit,
      }
    case 'text':
      return { kind: 'text', id: control.id, label: t(control.label), value: control.value }
  }
}

export function projectDeviceDetail(
  model: Draft<HeroModel>,
  tile: DeviceTile,
  lookup: CatalogLookup,
): DeviceDetail {
  const t: Resolve = (p) => resolveTileText(p, lookup)
  const oscillation = detailOscillationOf(model, t)
  return {
    tile,
    facts: model.facts.map((f) => ({ id: f.id, icon: f.icon, text: t(f.text), tone: f.tone })),
    badges: model.badges.map((b) => ({
      id: b.id,
      icon: b.icon,
      tone: b.tone,
      value: b.value,
      label: t(b.label),
    })),
    rows: model.rows
      .filter((row) => !model.gated.includes(row.id))
      .map((row) => ({
        id: row.id,
        icon: row.icon,
        label: row.label === undefined ? null : t(row.label),
        status: row.status === null ? null : t(row.status),
        pills: (row.pills ?? []).map((p) => ({ icon: p.icon, text: t(p.text), tone: p.tone })),
        controls: row.controls.map((c) => controlOf(c, t)),
      })),
    ...(oscillation === undefined ? {} : { oscillation }),
  }
}
