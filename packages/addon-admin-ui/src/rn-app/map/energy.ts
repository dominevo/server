/**
 * An energy system as a tile: its parts where there is room for them, else what the house takes. A
 * part nobody measured is a dash, and a system that did not answer is never drawn as nothing flowing.
 */
import type { EnergySystemStatus, HeroTone } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { WidgetRead } from '../../dashboards/data/widget-read'
import { energyText } from '../../dashboards/model/energy-text'
import { withUnit } from '../../dashboards/model/tenths'
import { type EnergyNode, energyNodes } from '../../dashboards/widgets/energy-nodes'
import { numberText } from '../../dashboards/widgets/number-text'
import type { EnergyPart, EnergyTileData } from '../tiles/EnergyTile'
import type { TileTone } from '../tiles/types'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { missingTile, quietTile } from './plain'
import { nameOf, stateOf } from './state'

export type EnergyDrawn =
  | { readonly kind: 'parts'; readonly data: EnergyTileData }
  | { readonly kind: 'tile'; readonly drawn: Drawn }

/** The parts in their circles need the whole width and two rows. */
const PARTS_W = 4
const PARTS_H = 2

/** As the drawing: what feeds the house, the house, what it keeps, the grid. */
const ORDER: readonly EnergyNode['id'][] = ['solar', 'house', 'heatPump', 'storage', 'grid']

const ICONS: Readonly<Record<EnergyNode['id'], string>> = {
  solar: 'sun',
  house: 'house',
  heatPump: 'flame',
  storage: 'battery',
  grid: 'zap',
}

const TONES: Readonly<Record<HeroTone, TileTone>> = {
  warning: 'warning',
  info: 'info',
  heat: 'heat',
  success: 'success',
  danger: 'danger',
  // The house is the quiet one among the coloured.
  primary: 'neutral',
  muted: 'neutral',
}

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
  denied: 'dashboardsApp.tile.gone',
} as const

function partOf(node: EnergyNode, { text, language }: MapContext): EnergyPart {
  const name = text(`dashboardsApp.energy.${node.id}`)
  // Five circles in a row leave no room for its whole name.
  const short = node.id === 'heatPump' ? text('dashboardsApp.energy.heatPumpShort') : name
  return {
    id: node.id,
    icon: ICONS[node.id],
    tone: node.value === null ? 'neutral' : TONES[node.tone],
    value: energyText(node.value, language),
    label: node.flow === null ? short : text(`dashboardsApp.energy.${node.flow}`),
    spoken: node.flow === null ? name : `${name}, ${text(`dashboardsApp.energy.${node.flow}`)}`,
  }
}

/** "Today 18.4 kWh produced", or what came from the grid where nothing is produced. */
function dayText(status: EnergySystemStatus, { text, language }: MapContext): string | undefined {
  const produced = status.solar?.todayKwh ?? null
  const imported = status.grid?.importTodayKwh ?? null
  const kwh = (value: number): string => numberText(value, null, language)
  if (produced !== null) return text('dashboardsApp.energy.produced', { kwh: kwh(produced) })
  return imported === null
    ? undefined
    : text('dashboardsApp.energy.imported', { kwh: kwh(imported) })
}

/** Under a thousand it is said in watts: "0.41 kW" is harder to read than "412 W". */
function powerText(node: EnergyNode, language: string): string | null {
  if (node.value === null) return null
  if (node.value.unit === 'W' && node.value.amount < 1000) {
    return withUnit(Math.round(node.value.amount), 'W', language) // i18n-ignore: unit symbol
  }
  return energyText(node.value, language)
}

/** The narrow tile: one part, the house before the others. */
function oneValue(
  context: MapContext,
  title: string | undefined,
  status: EnergySystemStatus,
  nodes: readonly EnergyNode[],
): Drawn {
  const { text, language, size } = context
  const node = nodes.find(({ id }) => id === 'house') ?? nodes[0]
  if (node === undefined) {
    const name = title ?? text('dashboardsApp.widget.energy')
    return quietTile(context, { name, line: text('dashboardsApp.energy.nothing'), icon: 'zap' })
  }
  const house = node.id === 'house'
  const name = title ?? text(`dashboardsApp.energy.${house ? 'use' : node.id}`)
  const value = powerText(node, language)
  const today = house ? (status.house?.todayKwh ?? null) : null
  const line =
    value === null
      ? text('dashboardsApp.tile.unknown')
      : today === null
        ? ''
        : text('dashboardsApp.energy.today', { kwh: numberText(today, null, language) })
  if (size.w === 1) {
    return quietTile(
      context,
      { name, line: value ?? line, icon: ICONS[node.id] },
      value === null ? 'unknown' : 'ok',
    )
  }
  return {
    kind: 'value',
    data: { ...stateOf(context), size: drawingSize(size, PARTS_H), title: name, value, line },
  }
}

export function energyDrawn(
  context: MapContext,
  read: TileRead,
  status: WidgetRead<EnergySystemStatus | null>,
  title: string | undefined,
): EnergyDrawn {
  const { text, size } = context
  const roomy = size.w >= PARTS_W && size.h >= PARTS_H
  /** What stands for a system there is nothing to draw of: as tall as its cells where they are two. */
  const quiet = (name: string, line: string, icon: string): EnergyDrawn => {
    if (!roomy) return { kind: 'tile', drawn: quietTile(context, { name, line, icon }, 'unknown') }
    const data = { ...stateOf(context, 'unknown'), size: drawingSize(size, PARTS_H) }
    return { kind: 'parts', data: { ...data, title: name, parts: [], note: line } }
  }
  if (read.status !== 'ok') {
    const drawn = missingTile(context, read.status)
    return roomy && drawn.kind === 'base'
      ? quiet(drawn.data.name, drawn.data.line, drawn.data.icon)
      : { kind: 'tile', drawn }
  }
  const { tile } = read
  const name = nameOf(context, tile)
  if (tile.state === 'offline') {
    return quiet(name, tile.stateText.text || text('dashboardsApp.tile.offline'), 'wifi-off')
  }
  const known = status.status === 'ok' ? status.data : null
  if (known === null) {
    const word = status.status === 'ok' ? 'dashboardsApp.tile.unknown' : NOT_READ[status.status]
    return quiet(name, text(word), 'zap')
  }
  const found = energyNodes(known)
  const nodes = ORDER.flatMap((id) => found.filter((node) => node.id === id))
  if (!roomy) return { kind: 'tile', drawn: oneValue(context, title, known, nodes) }
  const aside = dayText(known, context)
  return {
    kind: 'parts',
    data: {
      ...stateOf(context),
      size: drawingSize(size, PARTS_H),
      title: name,
      ...(aside !== undefined && { aside }),
      parts: nodes.map((node) => partOf(node, context)),
      ...(nodes.length === 0 && { note: text('dashboardsApp.energy.nothing') }),
    },
  }
}
