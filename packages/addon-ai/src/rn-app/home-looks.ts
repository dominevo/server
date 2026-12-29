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
  HomeChangeAction,
  HomeChangeEnd,
  HomeDeviceRow,
  HomePicture,
  HomeReading,
  HomeUnreadItem,
} from '@dominevo/types'

type Values = Extract<HomeBlock, { type: 'values' }>
type Table = Extract<HomeBlock, { type: 'table' }>

/** A word of the hub's closed lists; a newer hub may know more of them than this build. */
type Word = string

export interface DeviceRow extends Pick<HomeDeviceRow, 'deviceId' | 'name' | 'room' | 'reading'> {
  readonly kind: Word
  readonly state: Word | null
  /** The person may turn it on and off from here. */
  readonly control: boolean
}
export interface Figure extends Omit<Values['values'][number], 'label'> {
  readonly label: Word
}
export interface Column extends Omit<Table['columns'][number], 'label'> {
  readonly label: Word
}

/** One camera of an answer. The picture is not here: the app asks the hub for it, as the person. */
export interface CameraPicture extends Pick<HomePicture, 'deviceId' | 'name' | 'takenAt'> {
  readonly picture: HomePicture['picture']
  readonly why: Word | null
}

export type HomeResult =
  | { readonly type: 'devices'; readonly rows: readonly DeviceRow[] }
  | { readonly type: 'values'; readonly values: readonly Figure[] }
  | {
      readonly type: 'table'
      readonly columns: readonly Column[]
      readonly rows: readonly (readonly HomeCell[])[]
    }
  | { readonly type: 'pictures'; readonly cameras: readonly CameraPicture[] }
  /** Of a chat opened again: the hub shows only what a camera sees now, so none of these can be shown. */
  | { readonly type: 'past-pictures'; readonly cameras: readonly CameraPicture[] }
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

/** One thing of a change, as it was when it was proposed. */
export interface ChangeTarget extends Omit<DeviceRow, 'deviceId' | 'kind' | 'control'> {
  readonly kind: Word | null
}
export interface HomeChange {
  readonly action: HomeChangeAction
  readonly value: HomeReading | null
  readonly targets: readonly ChangeTarget[]
  /** The hub cannot see what it does. */
  readonly unseen: boolean
  /** What the steps of an Action do; `null` = none, or a hub that does not say it. */
  readonly does: { readonly steps: readonly string[]; readonly more: number } | null
}

/** A change the hub is ready to make, or why it is not. */
export type HomeProposal =
  | {
      readonly kind: 'change'
      /** The person's answer goes to the hub with it: nothing else makes the change. */
      readonly token: string
      readonly expiresInMs: number
      readonly change: HomeChange
    }
  | { readonly kind: 'none'; readonly reason: Word; readonly about: string | null }
  /** Of a hub newer than this app: nothing to say yes to. */
  | { readonly kind: 'unknown' }
  /** Of a chat opened again: it carries no token, so nothing can run it. `ending: null` = no answer was given. */
  | { readonly kind: 'past'; readonly change: HomeChange; readonly ending: ChangeEnding | null }

/** How a change ended, as the hub says it. */
export interface ChangeResult {
  readonly end: HomeChangeEnd
  readonly atMs: number | null
  readonly failed: readonly { readonly name: string; readonly reason: Word }[]
}

/** `maybe`: the hub knows it no more, after an answer that may have reached it. */
export interface ChangeEnding {
  readonly result: ChangeResult
  readonly maybe: boolean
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
  readonly proposal: HomeProposal | null
}

/** The online service that would get what is read in the home. */
export interface HomeDestination {
  readonly destinationId: string
  /** Its name, as the hub's catalog writes it; `null` when there is none to show. */
  readonly provider: string | null
  /** The service may use what it is sent, for example to improve its models. */
  readonly usesYourData: boolean
}

/** The service online that answers for the hub, and whether it may get what is read in the home. */
export interface HomeConsent {
  readonly destination: HomeDestination
  readonly allowed: boolean
}

/** An account of the person that was asked before another one answered (planning#1699). */
export interface PassedOver {
  readonly name: string
  readonly reason: Word
}

export interface HomeLooks {
  readonly runId: string
  readonly ageMs: number
  readonly looks: readonly HomeLook[]
  /** The hub waits for the person's yes to these before it sends anything of the home. */
  readonly consent: readonly HomeDestination[] | null
  /** The person's own accounts that were asked first and did not answer. */
  readonly passedOver: readonly PassedOver[]
}

export function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined
}
export const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
export const numberOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null
const isCell = (value: unknown): value is HomeCell =>
  value === null || typeof value === 'string' || numberOf(value) !== null

/** Every item read, or `null` when one cannot be: half a list would be read as the whole of it. */
export function listOf<T>(value: unknown, read: (item: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value)) return null
  const items: T[] = []
  for (const item of value) {
    const known = read(item)
    if (known === null) return null
    items.push(known)
  }
  return items
}

function readReading(value: unknown): HomeReading | null {
  const figure = numberOf(field(value, 'value'))
  return figure === null ? null : { value: figure, unit: textOf(field(value, 'unit')) ?? '' }
}

function readRow(value: unknown): DeviceRow | null {
  const deviceId = numberOf(field(value, 'deviceId'))
  const name = textOf(field(value, 'name'))
  const kind = textOf(field(value, 'kind'))
  if (deviceId === null || name === null || kind === null) return null
  return {
    deviceId,
    name,
    room: textOf(field(value, 'room')),
    kind,
    state: textOf(field(value, 'state')),
    reading: readReading(field(value, 'reading')),
    control: field(value, 'control') === 'power',
  }
}

const ACTIONS: ReadonlySet<unknown> = new Set<HomeChangeAction>([
  'turn_on',
  'turn_off',
  'open',
  'close',
  'set_position',
  'set_temperature',
  'run',
])
const ENDS: ReadonlySet<unknown> = new Set<HomeChangeEnd>([
  'done',
  'partly',
  'failed',
  'refused',
  'declined',
  'gone',
])
const isAction = (value: unknown): value is HomeChangeAction => ACTIONS.has(value)
const isEnd = (value: unknown): value is HomeChangeEnd => ENDS.has(value)

function readTarget(value: unknown): ChangeTarget | null {
  const name = textOf(field(value, 'name'))
  if (name === null) return null
  return {
    name,
    room: textOf(field(value, 'room')),
    kind: textOf(field(value, 'kind')),
    state: textOf(field(value, 'state')),
    reading: readReading(field(value, 'reading')),
  }
}

const UNREADABLE: HomeProposal = { kind: 'unknown' }

/** `undefined` = not read. A hub older than this field leaves it out. */
function readDoes(value: unknown): HomeChange['does'] | undefined {
  if (value === null || value === undefined) return null
  const steps = listOf(field(value, 'steps'), textOf)
  const more = numberOf(field(value, 'more'))
  return steps === null || more === null ? undefined : { steps, more }
}

/** `null`: not read whole. */
export function readChange(value: unknown): HomeChange | null {
  const action = field(value, 'action')
  const targets = listOf(field(value, 'targets'), readTarget)
  const asked = field(value, 'value')
  const amount = readReading(asked)
  const does = readDoes(field(value, 'does'))
  if (!isAction(action) || targets === null || targets.length === 0) return null
  if ((amount === null && asked !== null) || does === undefined) return null
  return { action, value: amount, targets, unseen: field(value, 'unseen') === true, does }
}

/** A card is drawn only from a change read whole: a yes to half of it would be a yes to something else. */
function readProposal(value: unknown): HomeProposal | null {
  if (value === null || value === undefined) return null
  if (field(value, 'status') === 'not_proposed') {
    const reason = textOf(field(value, 'reason'))
    return reason === null
      ? UNREADABLE
      : { kind: 'none', reason, about: textOf(field(value, 'about')) }
  }
  const token = textOf(field(value, 'token'))
  const expiresInMs = numberOf(field(value, 'expiresInMs'))
  const change = readChange(field(value, 'change'))
  if (token === null || expiresInMs === null || change === null) return UNREADABLE
  return { kind: 'change', token, expiresInMs, change }
}

/** `null`: the hub's word was not understood, so nothing is known of the change. */
export function readChangeResult(value: unknown): ChangeResult | null {
  const end = field(value, 'end')
  if (!isEnd(end)) return null
  const failed = listOf(field(value, 'failed'), (item) => {
    const name = textOf(field(item, 'name'))
    return name === null ? null : { name, reason: textOf(field(item, 'reason')) ?? 'failed' }
  })
  return { end, atMs: numberOf(field(value, 'atMs')), failed: failed ?? [] }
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

const isPicture = (value: unknown): value is HomePicture['picture'] =>
  value === 'now' || value === 'kept' || value === 'none'

function readCamera(value: unknown): CameraPicture | null {
  const deviceId = numberOf(field(value, 'deviceId'))
  const name = textOf(field(value, 'name'))
  const picture = field(value, 'picture')
  if (deviceId === null || name === null || !isPicture(picture)) return null
  const takenAt = textOf(field(value, 'takenAt'))
  return { deviceId, name, picture, takenAt, why: textOf(field(value, 'why')) }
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
    case 'pictures': {
      const cameras = listOf(field(value, 'cameras'), readCamera)
      return cameras === null ? UNKNOWN : { type: 'pictures', cameras }
    }
    case 'past-pictures': {
      const cameras = listOf(field(value, 'cameras'), readCamera)
      return cameras === null ? UNKNOWN : { type: 'past-pictures', cameras }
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

export function readLook(value: unknown): HomeLook | null {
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
    proposal: readProposal(field(value, 'proposal')),
  }
}

/** A longer word is not the name of a service, and would push the question away. */
const PROVIDER_CHARS = 40

function readDestination(value: unknown): HomeDestination | null {
  const destinationId = textOf(field(value, 'destinationId'))
  if (destinationId === null || destinationId === '') return null
  const provider = textOf(field(value, 'provider'))?.trim() ?? ''
  const shown = provider !== '' && provider.length <= PROVIDER_CHARS && !/\p{Cc}/u.test(provider)
  // Anything but a plain no is told as a yes: the person is warned, and the hub compares it.
  const usesYourData = field(value, 'usesYourData') !== false
  return { destinationId, provider: shown ? provider : null, usesYourData }
}

/** The services online of a list of destinations; `null` when there is none to ask about. */
function readServices(value: unknown): readonly HomeDestination[] | null {
  if (!Array.isArray(value)) return null
  const services = value.flatMap((item: unknown) => {
    const service = field(item, 'reach') === 'hub-cloud' ? readDestination(item) : null
    return service === null ? [] : [service]
  })
  return services.length === 0 ? null : services
}

/** `null`: no service online answers, or the hub does not say it in a way this build reads. */
export function readConsent(value: unknown): HomeConsent | null {
  const at = field(value, 'destination')
  const destination = readDestination(at)
  if (destination === null || field(at, 'reach') !== 'hub-cloud') return null
  return { destination, allowed: field(value, 'allowed') === true }
}

/** Every service online the hub offers for a chat, each once; `null` when it could not say. */
export function readOffered(value: unknown): readonly HomeDestination[] | null {
  const chat = field(value, 'chat')
  if (field(value, 'state') === 'unknown' || typeof field(value, 'state') !== 'string') return null
  const all = [field(chat, 'text'), field(chat, 'models')].flatMap(
    (list) => readServices(list) ?? [],
  )
  return [...new Map(all.map((service) => [service.destinationId, service])).values()]
}

/** Who usually answers this person's chats: `auto`, or the id of a model. */
export interface UsualChoice {
  readonly chat: string
  /** Models of their own accounts come before those of the house. */
  readonly ownFirst: boolean
}

export function readChoices(value: unknown): UsualChoice | null {
  const chat = textOf(field(value, 'chat'))
  if (chat === null || chat === '') return null
  return { chat, ownFirst: field(value, 'ownFirst') !== false }
}

export function readPassedOver(value: unknown): readonly PassedOver[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    const name = textOf(field(item, 'name'))
    const reason = textOf(field(item, 'reason'))
    return name === null || name === '' || reason === null ? [] : [{ name, reason }]
  })
}

/** `null`: the hub knows of no such answer, or does not say it in a way this build reads. */
export function readLooks(value: unknown): HomeLooks | null {
  const runId = textOf(field(value, 'runId'))
  const ageMs = numberOf(field(value, 'ageMs'))
  const looks = listOf(field(value, 'looks'), readLook)
  if (runId === null || ageMs === null || looks === null) return null
  return {
    runId,
    ageMs,
    looks,
    consent: readServices(field(value, 'homeConsent')),
    passedOver: readPassedOver(field(value, 'ownPassedOver')),
  }
}

/** The cards of an answer, in the order they were proposed. */
export const cardsOf = (looks: readonly HomeLook[]): readonly HomeLook[] =>
  looks.filter(({ proposal }) => proposal !== null && proposal.kind !== 'none')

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
