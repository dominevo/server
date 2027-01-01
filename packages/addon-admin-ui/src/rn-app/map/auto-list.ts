/** The devices a rule finds now, as rows. What did not answer is said: it is never "nothing". */
import {
  type DeviceRule,
  type DeviceTile,
  type ResolvedWidget,
  readDeviceRule,
} from '@dominevo/types'
import type { AutoRead } from '../../dashboards/data/auto-widgets'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { AutoRow } from '../../dashboards/data/pressed-rows'
import { batteryTone } from '../../dashboards/model/battery'
import { rewritten } from '../../dashboards/model/tenths'
import { mainAction } from '../../dashboards/model/tile-controls'
import { textSetting } from '../../dashboards/model/widget-name'
import { numberText } from '../../dashboards/widgets/number-text'
import { allWellText, isNumeric, ruleName } from '../../dashboards/widgets/rule-words'
import { onlyLooked } from '../commands/offered'
import type { Outcome } from '../commands/outcome'
import type { ListNote, ListRow, ListTileData } from '../tiles/ListTile'
import { sayWith } from '../words'
import type { MapContext } from './context'
import { stateOf } from './state'

type ListAnswer = Extract<ResolvedWidget, { kind: 'list' }>

export interface ListSources {
  readonly read: AutoRead
  readonly rows: readonly AutoRow[]
  readonly tileOf: (deviceId: number) => TileRead
  readonly commandOf: (deviceId: number) => Outcome['status'] | undefined
}

export interface ListDrawn {
  readonly data: ListTileData
  /** A press on the message reads again. */
  readonly retry?: boolean
}

const OUTCOMES = {
  running: 'dashboardsApp.command.running',
  failed: 'dashboardsApp.command.notRun',
  unsure: 'dashboardsApp.command.outcomeUnknown',
} as const

export const troubleOf = (
  command: 'failed' | 'unsure',
  { text }: MapContext,
): NonNullable<ListRow['trouble']> => ({
  text: text(OUTCOMES[command]),
  tone: command === 'failed' ? 'danger' : 'warning',
})

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
  gone: 'dashboardsApp.tile.gone',
} as const

interface RowContext {
  readonly context: MapContext
  readonly rule: DeviceRule
  readonly answer: ListAnswer
  readonly sources: ListSources
}

function valueOf(row: AutoRow, tile: DeviceTile, { context, rule, answer }: RowContext): ListRow {
  const { text, language } = context
  const base = {
    key: String(row.deviceId),
    name: tile.name,
    ...(row.room !== null && { place: row.room }),
  }
  if (tile.state === 'offline') {
    return { ...base, value: text('dashboardsApp.tile.offline'), tone: 'plain' }
  }
  if (row.value !== null) {
    const value = `${numberText(row.value, answer.decimals, language)} ${answer.unit}`.trim()
    const tone = rule.kind === 'battery' ? batteryTone(row.value) : 'muted'
    return { ...base, value, tone: tone === 'muted' ? 'plain' : tone }
  }
  const said = rewritten(tile.value?.text ?? tile.stateText.text, language)
  const tone = tile.tone === 'warning' || tile.tone === 'danger' ? tile.tone : 'plain'
  return { ...base, value: said, tone }
}

/** What a device can do has nothing to say about a number that is compared. */
function actionOf(tile: DeviceTile, { context, rule }: RowContext): ListRow['action'] {
  const still = context.stale || tile.state === 'offline' || tile.state === 'unknown'
  if (isNumeric(rule.kind) || still || onlyLooked(tile)) return undefined
  const main = mainAction(tile)
  return main ? { icon: main.icon, label: main.label.text } : undefined
}

function rowOf(row: AutoRow, shared: RowContext): ListRow {
  const { context, sources } = shared
  const read = sources.tileOf(row.deviceId)
  if (read.status !== 'ok') {
    const name = context.text(NOT_READ[read.status])
    return { key: String(row.deviceId), name, value: '', tone: 'plain' }
  }
  const drawn = valueOf(row, read.tile, shared)
  const command = sources.commandOf(row.deviceId)
  if (command === 'running') {
    return { ...drawn, value: context.text(OUTCOMES.running), tone: 'warning' }
  }
  // As on a tile: a command that failed can be pressed again, one nobody knows the end of cannot.
  const action = command === 'unsure' ? undefined : actionOf(read.tile, shared)
  return {
    ...drawn,
    ...(command !== undefined && { trouble: troubleOf(command, context) }),
    ...(action && { action }),
  }
}

/** What an empty list says: good news only when every device it looked at answered, just now. */
function nothingFound({ context, rule, answer }: RowContext): ListTileData['message'] {
  const { text, stale } = context
  const { checked, unread } = answer
  const well = allWellText(rule, sayWith(text))
  if (stale) {
    const last =
      checked === 0
        ? text('dashboardsApp.auto.noDevice')
        : unread > 0
          ? text('dashboardsApp.auto.unread', { count: unread, total: checked })
          : (well ?? text('dashboardsApp.auto.none'))
    return { text: `${last} · ${text('dashboardsApp.auto.old')}`, warns: true }
  }
  if (checked === 0) return { text: text('dashboardsApp.auto.noDevice') }
  if (unread > 0) {
    const said = text('dashboardsApp.auto.noneButUnread', { count: unread, total: checked })
    return { text: said, warns: true }
  }
  const seen = text('dashboardsApp.auto.checked', { count: checked })
  return {
    text: `${well ?? text('dashboardsApp.auto.none')} · ${seen}`,
    ...(well !== null && { good: true }),
  }
}

function notesOf({ context, answer }: RowContext): readonly ListNote[] {
  const { text, stale } = context
  const { matched, checked, unread, rows } = answer
  const more = matched - rows.length
  return [
    ...(more > 0 ? [{ text: text('dashboardsApp.auto.more', { count: more }) }] : []),
    ...(unread > 0
      ? [
          {
            text: text('dashboardsApp.auto.unread', { count: unread, total: checked }),
            warns: true,
          },
        ]
      : []),
    ...(stale ? [{ text: text('dashboardsApp.auto.old'), warns: true }] : []),
  ]
}

export function autoListDrawn(context: MapContext, sources: ListSources): ListDrawn {
  const { widget, text, language, size } = context
  const { read, rows } = sources
  const parsed = readDeviceRule(widget.config['rule'])
  const answer = read.status === 'ok' && read.answer.kind === 'list' ? read.answer : null
  const title =
    textSetting(widget, 'title') ??
    (parsed.ok
      ? ruleName(parsed.rule, { t: sayWith(text), language, unit: answer?.unit })
      : text('dashboardsApp.widget.auto-list'))
  const card = {
    size,
    title,
    titleHidden: widget.look?.title === 'hidden',
    rows: [],
    notes: [],
  }
  const saying = (line: string, retry?: boolean): ListDrawn => ({
    data: { ...card, ...stateOf(context, 'unknown'), message: { text: line } },
    ...(retry && { retry }),
  })
  if (!parsed.ok) return saying(text('dashboardsApp.auto.notUnderstood'))
  if (answer === null) {
    switch (read.status) {
      case 'pending':
        return saying(text('dashboardsApp.tile.loading'))
      case 'failed':
        return saying(text('dashboardsApp.tile.unread'), true)
      case 'needs-update':
        return saying(text('dashboardsApp.auto.hubNeedsUpdate'))
      case 'ok':
        return saying(text('dashboardsApp.auto.notUnderstood'))
    }
  }
  const shared: RowContext = { context, rule: parsed.rule, answer, sources }
  const data = { ...card, ...stateOf(context) }
  if (rows.length === 0) return { data: { ...data, message: nothingFound(shared) } }
  return {
    data: {
      ...data,
      aside: String(answer.matched),
      rows: rows.map((row) => rowOf(row, shared)),
      notes: notesOf(shared),
    },
  }
}
