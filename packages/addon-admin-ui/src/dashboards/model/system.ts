/**
 * What an administrator sees of the house in one tile (planning#1667): the summary of the system,
 * the nodes of the cluster, the recordings or the storage. The hub judges; here it is fitted to a
 * size. What was refused or not read is words and a dash, never a zero. Pure.
 */
import type {
  ClusterSummary,
  RecordingSummary,
  SystemSummary,
  SystemSummaryPart,
  SystemWidgetState,
} from '@dominevo/types'
import type { Say } from '../widgets/say'
import { type AttentionTone, sinceWords } from './attention'
import type { GridSize } from './layout'

export const SYSTEM_VIEWS = ['system', 'cluster', 'recordings', 'storage'] as const
export type SystemView = (typeof SYSTEM_VIEWS)[number]
/** The read of the hub a view is drawn from. */
export type SystemSource = 'system' | 'cluster' | 'recordings'

export type SystemTold =
  | { readonly source: 'system'; readonly answer: SystemSummary }
  | { readonly source: 'cluster'; readonly answer: ClusterSummary }
  | { readonly source: 'recordings'; readonly answer: RecordingSummary }

/** `failed.since`: when it was last read, where it ever was. `refused`: the person is no administrator. */
export type SystemRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly since: number | null }
  | { readonly status: 'refused' }
  | { readonly status: 'ok'; readonly told: SystemTold }

export type SystemTone = AttentionTone | 'info'

export interface SystemBar {
  /** Absent where nobody measured it: no bar, never an empty one. */
  readonly percent: number | null
  readonly text: string
  readonly tone: SystemTone
}

export interface SystemRow {
  readonly key: string
  /** The device the row opens. */
  readonly deviceId: number | null
  readonly name: string
  /** After the name, in a lower voice. */
  readonly aside: string | null
  readonly bars: readonly SystemBar[]
  readonly value: string | null
  readonly tone: SystemTone
}

export interface SystemCounter {
  readonly key: string
  readonly icon: string
  readonly count: string
  readonly label: string
  readonly tone: SystemTone
}

export interface SystemBoard {
  readonly view: SystemView
  readonly title: string
  /** Where there is little room. */
  readonly short: string
  readonly icon: string
  /** Beside the title: a dash where nobody knows it. */
  readonly count: string
  /** The same where the title has little room beside it. */
  readonly tally: string
  /** The title says how many rows there are: the ones that do not fit are not counted again. */
  readonly counted: boolean
  readonly tone: SystemTone
  /** The one line of a small tile. */
  readonly line: string
  readonly counters: readonly SystemCounter[]
  /** What each bar of a row measures. */
  readonly heads: readonly string[]
  readonly rows: readonly SystemRow[]
  /** How many rows the hub counted: it sends the first of them. */
  readonly total: number
  readonly foot: { readonly text: string; readonly bar: SystemBar | null } | null
  /** In the place of everything: nothing known. */
  readonly message: string | null
  /** Under the rows: what is missing from them. */
  readonly note: string | null
  /** Not for this person: words alone. */
  readonly quiet: boolean
}

export interface SystemContext {
  readonly say: Say
  readonly now: number
  /** The hour and the minute of an instant, as the person reads them. */
  readonly clock: (at: number) => string
  /** For the numbers. */
  readonly language: string
}

const DASH = '–'
const ICONS: Readonly<Record<SystemView, string>> = {
  system: 'zap',
  cluster: 'server',
  recordings: 'video',
  storage: 'hard-drive',
}
const SOURCES: Readonly<Record<SystemView, SystemSource>> = {
  system: 'system',
  cluster: 'cluster',
  recordings: 'recordings',
  storage: 'recordings',
}

export const systemSourceOf = (view: SystemView): SystemSource => SOURCES[view]

/** What a widget was set to show; anything else is the summary. */
export function systemViewOf(value: unknown): SystemView {
  return SYSTEM_VIEWS.find((view) => view === value) ?? 'system'
}

const percentText = (percent: number | null): string =>
  percent === null ? DASH : `${Math.round(percent)}%`

const barOf = (percent: number | null, state: SystemWidgetState): SystemBar => ({
  percent,
  text: percentText(percent),
  tone: percent === null ? 'neutral' : state === 'attention' ? 'warning' : 'info',
})

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']

export function bytesText(bytes: number, language: string): string {
  const step = Math.min(UNITS.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)))
  const value = (bytes / 1024 ** step).toLocaleString(language, { maximumFractionDigits: 1 })
  return `${value} ${UNITS[step]}`
}

type Parts = Extract<SystemSummary, { readonly status: 'ok' }>

const PARTS = [
  ['batteries', 'battery', 'warning'],
  ['consumables', 'droplet', 'warning'],
  ['offline', 'wifi-off', 'danger'],
  ['nodesDown', 'zap', 'danger'],
  ['updates', 'chevron-down', 'info'],
  ['storage', 'hard-drive', 'warning'],
] as const satisfies readonly (readonly [keyof Parts, string, SystemTone])[]

/** None wrong among the ones that told: with some silent, that is no count. */
const countOf = ({ state, count, unread }: SystemSummaryPart): number | null =>
  state === 'unknown' || count === null || (count === 0 && (unread ?? 0) > 0) ? null : count

function base(view: SystemView, { say }: SystemContext): SystemBoard {
  const text = say('dashboards.system.notRead')
  return {
    view,
    title: say(`dashboards.system.${view}`),
    short: say(`dashboards.system.${view}Short`),
    icon: ICONS[view],
    count: DASH,
    tally: DASH,
    counted: false,
    tone: 'neutral',
    line: text,
    counters: [],
    heads: [],
    rows: [],
    total: 0,
    foot: null,
    message: text,
    note: null,
    quiet: false,
  }
}

function summary(blank: SystemBoard, answer: Parts, { say }: SystemContext): SystemBoard {
  const counters = PARTS.map(([key, icon, wrong]): SystemCounter => {
    const part = answer[key]
    const count = countOf(part)
    const used = key === 'storage' ? answer.storage.usedPercent : null
    return {
      key,
      icon,
      count: used !== null ? percentText(used) : count === null ? DASH : String(count),
      label: say(`dashboards.system.part.${key}`, { count: count ?? 0 }),
      tone:
        count === null && used === null
          ? 'neutral'
          : part.state === 'attention'
            ? wrong
            : used !== null
              ? // Space is a figure: calm until the hub calls it nearly full.
                'info'
              : 'success',
    }
  })
  const toSee = PARTS.filter(([key]) => answer[key].state === 'attention').length
  const blind = counters.some((counter) => counter.tone === 'neutral')
  return {
    ...blank,
    counters,
    message: null,
    count: toSee > 0 || !blind ? String(toSee) : DASH,
    tally: toSee > 0 || !blind ? String(toSee) : DASH,
    tone: toSee > 0 ? 'warning' : blind ? 'neutral' : 'success',
    line:
      toSee > 0
        ? say('dashboards.system.toSee', { count: toSee })
        : blind
          ? blank.line
          : say('dashboards.attention.fine'),
  }
}

type Nodes = Extract<ClusterSummary, { readonly status: 'ok' }>

function cluster(blank: SystemBoard, { nodes }: Nodes, context: SystemContext): SystemBoard {
  const { say } = context
  if (nodes.state === 'unread') return blank
  const counted = { count: nodes.online, total: nodes.total }
  const rows = nodes.rows.map((node): SystemRow => {
    const row = { key: node.nodeId, deviceId: null, name: node.name, aside: null }
    if (!node.online) {
      return {
        ...row,
        bars: [],
        value:
          node.downSince === null
            ? say('dashboards.system.off')
            : say('dashboards.system.offSince', { since: sinceWords(node.downSince, context) }),
        tone: 'danger',
      }
    }
    return {
      ...row,
      bars: [barOf(node.cpuPercent, node.cpuState), barOf(node.memoryPercent, node.memoryState)],
      value: null,
      tone: 'neutral',
    }
  })
  return {
    ...blank,
    count: say('dashboards.system.of', counted),
    tally: say('dashboards.system.ofShort', counted),
    counted: true,
    tone: nodes.online < nodes.total ? 'danger' : nodes.complete ? 'success' : 'neutral',
    line: say('dashboards.system.on', counted),
    heads: ['CPU', 'RAM'],
    rows,
    total: nodes.total,
    message: null,
  }
}

type Footage = Extract<RecordingSummary, { readonly status: 'ok' }>

function footOf({ storage }: Footage, { say, language }: SystemContext): SystemBoard['foot'] {
  if (storage.state === 'unread') return { text: say('dashboards.system.diskNotRead'), bar: null }
  return {
    text:
      storage.freeBytes === null
        ? say('dashboards.system.diskNotRead')
        : say('dashboards.system.left', { size: bytesText(storage.freeBytes, language) }),
    bar: storage.usedPercent === null ? null : barOf(storage.usedPercent, 'fine'),
  }
}

function recordings(blank: SystemBoard, answer: Footage, context: SystemContext): SystemBoard {
  const { say } = context
  const { cameras } = answer
  const foot = footOf(answer, context)
  if (cameras.state === 'unread') return { ...blank, foot }
  const counted = { count: cameras.recording, total: cameras.total }
  const rows = cameras.rows.map((camera): SystemRow => {
    const row = { key: String(camera.deviceId), deviceId: camera.deviceId, name: camera.name }
    const plain = { ...row, aside: null, bars: [], tone: 'neutral' as const }
    switch (camera.state) {
      case 'stopped':
        return {
          ...plain,
          aside:
            camera.stoppedSince === null
              ? say('dashboards.system.stopped')
              : say('dashboards.system.stoppedSince', {
                  since: sinceWords(camera.stoppedSince, context),
                }),
          value: null,
          tone: 'warning',
        }
      case 'waiting':
        return { ...plain, value: say('dashboards.attention.word.waiting') }
      case 'unread':
        return { ...plain, value: DASH }
      default:
        return {
          ...plain,
          value:
            camera.daysKept === null
              ? DASH
              : say('dashboards.system.days', { count: Math.floor(camera.daysKept) }),
        }
    }
  })
  return {
    ...blank,
    count: say('dashboards.system.of', counted),
    tally: say('dashboards.system.ofShort', counted),
    counted: true,
    tone: cameras.stopped > 0 ? 'warning' : cameras.unread > 0 ? 'neutral' : 'success',
    line: say('dashboards.system.of', counted),
    rows,
    total: cameras.total,
    foot,
    message: null,
    note: cameras.unread > 0 ? say('dashboards.attention.unread', { count: cameras.unread }) : null,
  }
}

function storage(blank: SystemBoard, answer: Footage, context: SystemContext): SystemBoard {
  const { say } = context
  const told = answer.storage
  if (told.state === 'unread') return blank
  const used = told.usedPercent
  // The hub judges the location the figure is of; another class nearly full is a row below.
  const wrong = told.classes.some((one) => one.class === told.class && one.state === 'attention')
  return {
    ...blank,
    count: percentText(used),
    tally: percentText(used),
    tone: used === null ? 'neutral' : wrong ? 'warning' : 'info',
    line: used === null ? blank.line : say('dashboards.system.used', { percent: Math.round(used) }),
    total: told.classes.length,
    rows: told.classes.map(
      (one): SystemRow => ({
        key: one.class,
        deviceId: null,
        name: one.name,
        aside: null,
        bars: [barOf(one.usedPercent, one.state)],
        value: null,
        tone: 'neutral',
      }),
    ),
    foot: footOf(answer, context),
    message: null,
  }
}

/** The whole of a view, whatever the size of its tile. */
export function systemBoard(
  read: SystemRead,
  view: SystemView,
  context: SystemContext,
): SystemBoard {
  const { say, clock } = context
  const blank = base(view, context)
  if (read.status === 'pending') {
    return { ...blank, message: say('dashboards.attention.reading') }
  }
  if (read.status === 'failed') {
    return read.since === null
      ? blank
      : { ...blank, message: say('dashboards.system.notReadSince', { time: clock(read.since) }) }
  }
  if (read.status === 'refused' || read.told.answer.status === 'refused') {
    return { ...blank, message: say('dashboards.system.adminOnly'), quiet: true }
  }
  const { told } = read
  // An answer to another question than the tile asks is no answer.
  if (told.source !== SOURCES[view] || told.answer.status !== 'ok') return blank
  if (told.source === 'system') return summary(blank, told.answer, context)
  if (told.source === 'cluster') return cluster(blank, told.answer, context)
  return view === 'storage'
    ? storage(blank, told.answer, context)
    : recordings(blank, told.answer, context)
}

export type SystemFace =
  | { readonly form: 'words'; readonly text: string }
  | {
      readonly form: 'badge' | 'pill'
      readonly icon: string
      readonly name: string
      readonly line: string
      readonly tone: SystemTone
    }
  /** The rows are the ones that fit; `wide`: there is the room of the whole page across. */
  | { readonly form: 'board'; readonly wide: boolean; readonly board: SystemBoard }

const WIDE = 4

/** What a tile of this size draws of a view. Nothing in it scrolls. */
export function systemFace(board: SystemBoard, size: GridSize, say: Say): SystemFace {
  if (board.quiet) {
    // One cell has the room of two short words.
    const key = size.w < 2 ? 'adminOnlyShort' : 'adminOnly'
    return { form: 'words', text: say(`dashboards.system.${key}`) }
  }
  if (size.h < 2) {
    return {
      form: size.w < 2 ? 'badge' : 'pill',
      icon: board.icon,
      name: size.w < 2 ? board.short : board.title,
      line: board.line,
      tone: board.tone,
    }
  }
  // The title is a line, and so are what the bars measure, the disk and what is missing.
  const room = (note: boolean): number =>
    3 * size.h -
    1 -
    (board.heads.length > 0 ? 1 : 0) -
    (board.foot !== null ? 1 : 0) -
    (note ? 1 : 0)
  const all = Math.max(board.total, board.rows.length)
  const plain = room(board.note !== null)
  const kept =
    board.counted || (all <= board.rows.length && all <= plain)
      ? Math.min(board.rows.length, Math.max(0, plain))
      : Math.max(0, Math.min(board.rows.length, room(true)))
  const more = board.counted ? 0 : all - kept
  return {
    form: 'board',
    wide: size.w >= WIDE,
    board: {
      ...board,
      count: size.w >= WIDE ? board.count : board.tally,
      rows: board.rows.slice(0, kept),
      note:
        [more > 0 ? say('dashboards.attention.more', { count: more }) : null, board.note]
          .filter((one) => one !== null)
          .join(' · ') || null,
    },
  }
}
