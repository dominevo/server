/**
 * The hero model, projected to a {@link DeviceDetail}: the facts, badges and every row the
 * caller may use, with their controls. A part the model gates (`gated`) is not drawn, as for a
 * tile. Pure: selects from the model, computes nothing the model did not already say, except the
 * readings a detail alone has room for (`detail-readings.ts`), which it takes from the slices.
 *
 * Every id is unique within its list: a client draws the facts, the badges and the rows by id, and
 * the model may repeat one (four air-quality facts, a row per circuit of a heat pump).
 */
import type { Phrase } from '../../i18n/phrase.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import type { Draft } from '../hero/hero-draft.js'
import type { HeroControl, HeroModel } from '../hero/hero-model.js'
import type { DeviceDetail, DetailControl, DetailRow } from './detail-schema.js'
import { detailReadingsOf } from './detail-readings.js'
import { detailOscillationOf } from './oscillation-view.js'
import { formatDegrees, thermalGoal } from '../hero/climate-view.js'
import { heroEnglish, heroValue } from '../hero/hero-draft.js'
import type { HeroFact } from '../hero/hero-model.js'
import { resolveTileText, tileLeadsWithMeasured } from './project-device-tile.js'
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

/** The id of the fact that says "target (measured)" for a device that heats or cools. */
const THERMAL_FACT_ID = 'climate'

/**
 * The facts of a detail whose tile already leads with the measured temperature
 * (planning#1524): the thermal fact keeps the target alone, built from the tile's numbers, and is
 * dropped when there is none. Any other tile keeps the hero's facts as they are.
 */
function factsOf(model: Draft<HeroModel>, tile: DeviceTile): readonly Draft<HeroFact>[] {
  const thermal = tile.thermal
  if (thermal === undefined || !tileLeadsWithMeasured(tile)) return model.facts
  const goal = thermalGoal(thermal.target, thermal.targetRange)
  return model.facts.flatMap((f) => {
    if (f.id !== THERMAL_FACT_ID) return [f]
    if (goal === null) return []
    return [{ ...f, text: heroValue(typeof goal === 'string' ? goal : formatDegrees(goal)) }]
  })
}

interface WithId {
  readonly id: string
}

/** The first of a repeated id keeps it, the next ones are `<id>:2`, `<id>:3`, in list order. */
function withUniqueIds<T extends WithId>(items: readonly T[]): readonly T[] {
  const taken = new Set(items.map((item) => item.id))
  const seen = new Set<string>()
  return items.map((item) => {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      return item
    }
    let n = 2
    while (taken.has(`${item.id}:${n}`)) n += 1
    const id = `${item.id}:${n}`
    taken.add(id)
    return { ...item, id }
  })
}

const sameFact = (a: Draft<HeroFact>, b: Draft<HeroFact>): boolean =>
  a.id === b.id && a.icon === b.icon && heroEnglish(a.text) === heroEnglish(b.text)

/** `slices` are the raw cap slices the model was built from. */
export function projectDeviceDetail(
  model: Draft<HeroModel>,
  tile: DeviceTile,
  lookup: CatalogLookup,
  slices: Readonly<Record<string, unknown>> = {},
): DeviceDetail {
  const t: Resolve = (p) => resolveTileText(p, lookup)
  const oscillation = detailOscillationOf(model, t)
  const readings = detailReadingsOf(slices)
  const facts = factsOf(model, tile)
    .filter((f) => !readings.restated.some((said) => sameFact(said, f)))
    .map((f) => ({ id: f.id, icon: f.icon, text: t(f.text), tone: f.tone }))
  const badges = model.badges.map((b) => ({
    id: b.id,
    icon: b.icon,
    tone: b.tone,
    value: b.value,
    label: t(b.label),
  }))
  const rows: readonly DetailRow[] = [
    ...model.rows
      .filter((row) => !model.gated.includes(row.id))
      .map((row) => ({
        id: row.id,
        icon: row.icon,
        label: row.label === undefined ? null : t(row.label),
        status: row.status === null ? null : t(row.status),
        pills: (row.pills ?? []).map((p) => ({ icon: p.icon, text: t(p.text), tone: p.tone })),
        controls: row.controls.map((c) => controlOf(c, t)),
      })),
    ...readings.rows.map((r) => ({
      id: r.id,
      icon: r.icon,
      label: t(r.label),
      status: t(r.value),
      pills: [],
      controls: [],
    })),
  ]
  return {
    tile,
    facts: withUniqueIds(facts),
    badges: withUniqueIds(badges),
    rows: withUniqueIds(rows),
    ...(oscillation === undefined ? {} : { oscillation }),
  }
}
