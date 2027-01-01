/**
 * The card of one device as a list: its state with its main button, then everything the hub reads
 * to this person of it. Its controls are in the sheet a press opens.
 */
import type { DetailControl, DeviceDetail, DeviceTile, HeroTone } from '@dominevo/types'
import { localNumbers } from '../../dashboards/model/tenths'
import { mainAction } from '../../dashboards/model/tile-controls'
import { textSetting } from '../../dashboards/model/widget-name'
import { onlyLooked } from '../commands/offered'
import type { Outcome } from '../commands/outcome'
import type { DetailAnswered } from '../sheet/use-detail'
import type { ListRow, ListTileData } from '../tiles/ListTile'
import { troubleOf } from './auto-list'
import type { MapContext } from './context'
import { stateOf } from './state'

export const STATE_ROW = 'state'

export interface CardSources {
  readonly tile: DeviceTile
  readonly read: Pick<DetailAnswered, 'detail' | 'status' | 'old'>
  readonly command: Outcome['status'] | undefined
}

export interface CardDrawn {
  readonly data: ListTileData
  /** A press on the message reads again. */
  readonly retry?: boolean
}

const toneOf = (tone: HeroTone): ListRow['tone'] =>
  tone === 'warning' || tone === 'danger' ? tone : 'plain'

const reading = (key: string, name: string, value = '', tone: HeroTone = 'muted'): ListRow => ({
  key,
  name,
  value,
  tone: toneOf(tone),
})

/** What a control stands at. A button says nothing until it is pressed. */
function controlReading(control: DetailControl, { text }: MapContext): ListRow[] {
  switch (control.kind) {
    case 'slider':
      return control.value === null
        ? []
        : [reading(control.id, control.label.text, `${control.value} ${control.unit}`.trim())]
    case 'toggle': {
      const value = text(`dashboardsApp.sheet.${control.on ? 'on' : 'off'}`)
      return [reading(control.id, control.label.text, value)]
    }
    case 'picker': {
      const current = control.options.find((one) => one.value === control.current)
      return current ? [reading(control.id, control.label.text, current.label.text)] : []
    }
    default:
      return []
  }
}

function readingsOf(detail: DeviceDetail, context: MapContext): readonly ListRow[] {
  const said = detail.tile.value?.text
  return [
    ...detail.facts
      .filter((fact) => fact.text.text !== said)
      .map((fact) => reading(`fact-${fact.id}`, fact.text.text, '', fact.tone)),
    ...detail.badges.map((badge) => reading(`badge-${badge.id}`, badge.label.text)),
    ...detail.rows.flatMap((row) => {
      const value = [row.status?.text, ...row.pills.map((pill) => pill.text.text)]
        .filter(Boolean)
        .join(' · ')
      const label = row.label?.text
      const head =
        label === undefined && value === ''
          ? []
          : [reading(`row-${row.id}`, label ?? value, label === undefined ? '' : value)]
      return [...head, ...row.controls.flatMap((control) => controlReading(control, context))]
    }),
  ].map((one) => ({
    ...one,
    name: localNumbers(one.name, context.language),
    value: localNumbers(one.value, context.language),
  }))
}

/** The first row: how the device is now, and the one thing a press does to it. */
function stateRow(context: MapContext, { tile, command }: CardSources): ListRow {
  const { text, language, stale } = context
  const lost = tile.state === 'offline' || tile.state === 'unknown'
  const [name, value] = lost
    ? [text(`dashboardsApp.tile.${tile.state === 'offline' ? 'offline' : 'unknown'}`), '']
    : [tile.stateText.text, tile.value?.text ?? '']
  const said = [name, value].filter((one) => one !== '' && one !== '—')
  const [first = text('dashboardsApp.tile.unknown'), second = ''] = [...new Set(said)].map((one) =>
    localNumbers(one, language),
  )
  const base = reading(STATE_ROW, first, second, tile.tone)
  if (command === 'running') {
    return { ...base, value: text('dashboardsApp.command.running'), tone: 'warning' }
  }
  const row = { ...base, ...(command && { trouble: troubleOf(command, context) }) }
  // As on a tile: a command that failed can be pressed again, one nobody knows the end of cannot.
  const main = lost || stale || command === 'unsure' || onlyLooked(tile) ? null : mainAction(tile)
  if (!main) return row
  const of = textSetting(context.widget, 'title') ?? tile.name
  return { ...row, action: { icon: main.icon, label: main.label.text, of } }
}

export function deviceCardDrawn(context: MapContext, sources: CardSources): CardDrawn {
  const { widget, size, text, stale } = context
  const { tile, read } = sources
  const data = {
    size,
    title: textSetting(widget, 'title') ?? tile.name,
    titleHidden: widget.look?.title === 'hidden',
    ...stateOf(context),
    notes: [
      ...(tile.state === 'offline' ? [{ text: text('dashboardsApp.card.away'), warns: true }] : []),
      ...(stale ? [{ text: text('dashboardsApp.sheet.old'), warns: true }] : []),
      // The state is its tile's and may be fresh: it is the readings under it that are not.
      ...(read.old && !stale
        ? [{ text: text('dashboardsApp.card.oldReadings'), warns: true }]
        : []),
    ],
  }
  const state = stateRow(context, sources)
  if (read.detail === null) {
    const key = read.status === 'pending' ? 'loading' : read.status === 'failed' ? 'unread' : 'gone'
    return {
      data: { ...data, rows: [state], message: { text: text(`dashboardsApp.tile.${key}`) } },
      ...(read.status === 'failed' && { retry: true }),
    }
  }
  return { data: { ...data, rows: [state, ...readingsOf(read.detail, context)] } }
}

/** A device whose tile is not there: only what became of the read, never a name it was given. */
export function noCardDrawn(context: MapContext, status: 'pending' | 'failed' | 'gone'): CardDrawn {
  const { size, text, widget } = context
  const key = status === 'pending' ? 'loading' : status === 'failed' ? 'unread' : 'gone'
  return {
    data: {
      size,
      title: text('dashboardsApp.device'),
      titleHidden: widget.look?.title === 'hidden',
      ...stateOf(context, 'unknown'),
      rows: [],
      notes: [],
      message: { text: text(`dashboardsApp.tile.${key}`) },
    },
    ...(status === 'failed' && { retry: true }),
  }
}
