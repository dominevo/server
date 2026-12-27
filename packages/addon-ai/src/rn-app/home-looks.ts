/**
 * home-looks — what the hub says it looked at in the home for one answer (planning#1665), read field by field. Pure.
 *
 * The kit gives an app the hub's answers as they came. A hub without this, or an answer of another shape, is taken as
 * "nothing was said"; a block of a kind this build does not know keeps its place, so the person is told of it.
 */
import type {
  AiAssistChatLook,
  HomeAnswer,
  HomeBlock,
  HomeCell,
  HomeDeviceRow,
  HomeUnreadItem,
} from '@dominevo/types'

type Values = Extract<HomeBlock, { type: 'values' }>
type Table = Extract<HomeBlock, { type: 'table' }>

/** A word of the hub's closed lists; a newer hub may know more of them than this build. */
type Word = string

export interface DeviceRow extends Pick<HomeDeviceRow, 'deviceId' | 'name' | 'room' | 'reading'> {
  readonly kind: Word
  readonly state: Word | null
}
export interface Figure extends Omit<Values['values'][number], 'label'> {
  readonly label: Word
}
export interface Column extends Omit<Table['columns'][number], 'label'> {
  readonly label: Word
}

export type HomeResult =
  | { readonly type: 'devices'; readonly rows: readonly DeviceRow[] }
  | { readonly type: 'values'; readonly values: readonly Figure[] }
  | {
      readonly type: 'table'
      readonly columns: readonly Column[]
      readonly rows: readonly (readonly HomeCell[])[]
    }
  /** Of a hub newer than this app. */
  | { readonly type: 'unknown' }

/** What is not in the answer, or is not of now. */
export interface UnreadItem extends Pick<HomeUnreadItem, 'name' | 'since'> {
  readonly reason: Word
}
export interface Unread {
  /** Of all of them: `items` may name fewer. */
  readonly count: number
  readonly items: readonly UnreadItem[]
}

export interface HomeLook {
  readonly id: string
  readonly function: Word
  readonly state: AiAssistChatLook['state']
  readonly about: HomeAnswer['about'] | null
  readonly block: HomeResult | null
  /** Rows left out. */
  readonly more: number
  readonly credit: HomeAnswer['credit']
  readonly unread: Unread | null
}

/** The online service that would get what is read in the home. */
export interface HomeDestination {
  readonly destinationId: string
  /** Its name, as the hub's catalog writes it; `null` when there is none to show. */
  readonly provider: string | null
}

/** The service online that answers for the hub, and whether it may get what is read in the home. */
export interface HomeConsent {
  readonly destination: HomeDestination
  readonly allowed: boolean
}

export interface HomeLooks {
  readonly runId: string
  readonly ageMs: number
  readonly looks: readonly HomeLook[]
  /** The hub waits for the person's yes before it sends anything of the home. */
  readonly consent: HomeDestination | null
}

function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined
}
const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const numberOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null
const isCell = (value: unknown): value is HomeCell =>
  value === null || typeof value === 'string' || numberOf(value) !== null

/** Every item read, or `null` when one cannot be: half a list would be read as the whole of it. */
function listOf<T>(value: unknown, read: (item: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value)) return null
  const items: T[] = []
  for (const item of value) {
    const known = read(item)
    if (known === null) return null
    items.push(known)
  }
  return items
}

function readRow(value: unknown): DeviceRow | null {
  const deviceId = numberOf(field(value, 'deviceId'))
  const name = textOf(field(value, 'name'))
  const kind = textOf(field(value, 'kind'))
  if (deviceId === null || name === null || kind === null) return null
  const reading = field(value, 'reading')
  const figure = numberOf(field(reading, 'value'))
  return {
    deviceId,
    name,
    room: textOf(field(value, 'room')),
    kind,
    state: textOf(field(value, 'state')),
    reading: figure === null ? null : { value: figure, unit: textOf(field(reading, 'unit')) ?? '' },
  }
}

function readColumn(value: unknown): Column | null {
  const label = textOf(field(value, 'label'))
  return label === null ? null : { label, unit: textOf(field(value, 'unit')) }
}

function readFigure(value: unknown): Figure | null {
  const column = readColumn(value)
  const figure = field(value, 'value')
  return column === null || !isCell(figure) ? null : { ...column, value: figure }
}

const UNKNOWN: HomeResult = { type: 'unknown' }

function readBlock(value: unknown): HomeResult | null {
  if (value === null || value === undefined) return null
  switch (field(value, 'type')) {
    case 'devices': {
      const rows = listOf(field(value, 'rows'), readRow)
      return rows === null ? UNKNOWN : { type: 'devices', rows }
    }
    case 'values': {
      const values = listOf(field(value, 'values'), readFigure)
      return values === null ? UNKNOWN : { type: 'values', values }
    }
    case 'table': {
      const columns = listOf(field(value, 'columns'), readColumn)
      const rows = listOf(field(value, 'rows'), (row) => {
        const cells = Array.isArray(row) ? row : []
        return cells.length === columns?.length && cells.every(isCell) ? cells : null
      })
      return columns === null || rows === null ? UNKNOWN : { type: 'table', columns, rows }
    }
    default:
      return UNKNOWN
  }
}

function readAbout(value: unknown): HomeLook['about'] {
  if (typeof value !== 'object' || value === null) return null
  return {
    place: textOf(field(value, 'place')),
    count: numberOf(field(value, 'count')),
    atLeast: field(value, 'atLeast') === true,
  }
}

function readUnread(value: unknown): Unread | null {
  const count = numberOf(field(value, 'count'))
  const items = listOf(field(value, 'items'), (item): UnreadItem | null => {
    const reason = textOf(field(item, 'reason'))
    if (reason === null) return null
    return { name: textOf(field(item, 'name')), reason, since: textOf(field(item, 'since')) }
  })
  return count === null || count <= 0 || items === null ? null : { count, items }
}

const isState = (value: unknown): value is HomeLook['state'] =>
  value === 'looking' || value === 'done' || value === 'refused' || value === 'failed'

function readLook(value: unknown): HomeLook | null {
  const id = textOf(field(value, 'id'))
  const name = textOf(field(value, 'function'))
  const state = field(value, 'state')
  if (id === null || name === null || !isState(state)) return null
  const credit = field(value, 'credit')
  const shortText = textOf(field(credit, 'shortText'))
  const url = textOf(field(credit, 'url'))
  return {
    id,
    function: name,
    state,
    about: readAbout(field(value, 'about')),
    block: readBlock(field(value, 'block')),
    more: numberOf(field(value, 'more')) ?? 0,
    credit: shortText === null || url === null ? null : { shortText, url },
    unread: readUnread(field(value, 'unread')),
  }
}

/** A longer word is not the name of a service, and would push the question away. */
const PROVIDER_CHARS = 40

function readDestination(value: unknown): HomeDestination | null {
  const destinationId = textOf(field(value, 'destinationId'))
  if (destinationId === null || destinationId === '') return null
  const provider = textOf(field(value, 'provider'))?.trim() ?? ''
  const shown = provider !== '' && provider.length <= PROVIDER_CHARS && !/\p{Cc}/u.test(provider)
  return { destinationId, provider: shown ? provider : null }
}

/** `null`: no service online answers, or the hub does not say it in a way this build reads. */
export function readConsent(value: unknown): HomeConsent | null {
  const at = field(value, 'destination')
  const destination = readDestination(at)
  if (destination === null || field(at, 'reach') !== 'hub-cloud') return null
  return { destination, allowed: field(value, 'allowed') === true }
}

/** `null`: the hub knows of no such answer, or does not say it in a way this build reads. */
export function readLooks(value: unknown): HomeLooks | null {
  const runId = textOf(field(value, 'runId'))
  const ageMs = numberOf(field(value, 'ageMs'))
  const looks = listOf(field(value, 'looks'), readLook)
  if (runId === null || ageMs === null || looks === null) return null
  return { runId, ageMs, looks, consent: readDestination(field(value, 'homeConsent')) }
}

/** The results to draw: each one once, however often the model asked for it. What could not be read is one too. */
export function resultsOf(looks: readonly HomeLook[]): readonly HomeLook[] {
  const seen = new Set<string>()
  return looks.filter((look) => {
    if (look.state !== 'done' || (look.block === null && look.unread === null)) return false
    const key = JSON.stringify([look.block, look.unread])
    if (seen.has(key) && look.block?.type !== 'unknown') return false
    seen.add(key)
    return true
  })
}
