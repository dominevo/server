/**
 * own-accounts — the AI accounts a person has for themselves (planning#1699), as the hub tells them, read field by
 * field. Pure. A word this build does not know is "not known", never "works" and never "broken".
 */
import { quotaEndOf } from '../../own/quota-end.js'
import { field, listOf, numberOf, textOf } from '../home-looks.js'

export type OwnState = 'works' | 'key-refused' | 'quota-over' | 'unknown'

export interface OwnModel {
  /** The same id it has in the list of who answers. */
  readonly id: string
  readonly label: string
  /** It can look at photos. */
  readonly images: boolean
  readonly picked: boolean
}

export interface OwnService {
  /** Of the hub's own list of services online. */
  readonly service: string
  readonly name: string
  readonly company: string
  /** Where a key is made. */
  readonly keysUrl: string
}

export interface OwnAccount extends OwnService {
  readonly accountId: string
  /** Where its limit is raised. */
  readonly limitsUrl: string
  readonly state: OwnState
  /** Since when it is so; `null` = the hub does not say. */
  readonly since: number | null
  /** When it starts again; `null` = nobody knows. */
  readonly until: number | null
  readonly lastAnswerAt: number | null
  readonly usesYourData: boolean
  readonly models: readonly OwnModel[]
}

export interface OwnAccounts {
  /** `false`: none of them can be used; `mayUse` tells the two reasons apart. */
  readonly allowed: boolean
  /** `false`: the assistant is not there for this person, whatever the administrator's switch says. */
  readonly mayUse: boolean
  readonly services: readonly OwnService[]
  readonly accounts: readonly OwnAccount[]
}

/** Why a try with a key did not go well. `not-reached` says nothing about the key. */
export type OwnRefusal =
  | 'key-refused'
  | 'not-reached'
  /** The credit is used up: it says nothing against the key. */
  | 'quota-over'
  | 'too-many'
  | 'not-allowed'
  | 'already-there'
  | 'locked'
  | 'gone'
  /** The hub was not heard, or said something this build does not know. */
  | 'unheard'

export interface FoundModel extends Omit<OwnModel, 'picked'> {
  readonly suggested: boolean
}
export type KeyTest =
  | { readonly status: 'works'; readonly models: readonly FoundModel[] }
  | { readonly status: 'refused'; readonly why: OwnRefusal }

export type OwnSaved = 'saved' | OwnRefusal

const isHttps = (url: string | null): url is string =>
  url !== null && /^https:\/\/[^\s]+$/.test(url)

function readService(value: unknown): OwnService | null {
  const service = textOf(field(value, 'service'))
  const name = textOf(field(value, 'name'))
  const company = textOf(field(value, 'company'))
  const keysUrl = textOf(field(value, 'keysUrl'))
  if (service === null || name === null || company === null || !isHttps(keysUrl)) return null
  return { service, name, company, keysUrl }
}

function readNamed(value: unknown): Omit<OwnModel, 'picked'> | null {
  const id = textOf(field(value, 'id'))
  const label = textOf(field(value, 'label'))
  if (id === null || id === '' || label === null) return null
  return { id, label, images: field(value, 'images') === true }
}

function readOwnModel(value: unknown): OwnModel | null {
  const named = readNamed(value)
  return named === null ? null : { ...named, picked: field(value, 'picked') === true }
}

const isKnownState = (value: unknown): value is OwnState =>
  value === 'works' || value === 'key-refused' || value === 'quota-over'

function readAccount(value: unknown): OwnAccount | null {
  const service = readService(value)
  const accountId = textOf(field(value, 'accountId'))
  const limitsUrl = textOf(field(value, 'limitsUrl'))
  const models = listOf(field(value, 'models'), readOwnModel)
  const state = field(value, 'state')
  if (service === null || accountId === null || models === null) return null
  return {
    ...service,
    accountId,
    limitsUrl: isHttps(limitsUrl) ? limitsUrl : service.keysUrl,
    state: isKnownState(state) ? state : 'unknown',
    since: numberOf(field(value, 'since')),
    until: numberOf(field(value, 'until')),
    lastAnswerAt: numberOf(field(value, 'lastAnswerAt')),
    // Anything but a plain no is told as a yes.
    usesYourData: field(value, 'usesYourData') !== false,
    models,
  }
}

/** `null`: not read whole. Half a list would be told as the whole of it. */
export function readOwnAccounts(value: unknown): OwnAccounts | null {
  const allowed = field(value, 'allowed')
  const services = listOf(field(value, 'services'), readService)
  const accounts = listOf(field(value, 'accounts'), readAccount)
  if (typeof allowed !== 'boolean' || services === null || accounts === null) return null
  return { allowed, mayUse: field(value, 'mayUse') !== false, services, accounts }
}

const REFUSALS: ReadonlySet<unknown> = new Set<OwnRefusal>([
  'key-refused',
  'not-reached',
  'quota-over',
  'too-many',
  'not-allowed',
  'already-there',
  'locked',
  'gone',
])
const isRefusal = (value: unknown): value is OwnRefusal => REFUSALS.has(value)

export function readRefusal(value: unknown): OwnRefusal {
  const status = field(value, 'status')
  return isRefusal(status) ? status : 'unheard'
}

export function readKeyTest(value: unknown): KeyTest {
  const models = listOf(field(value, 'models'), (item): FoundModel | null => {
    const named = readNamed(item)
    return named === null ? null : { ...named, suggested: field(item, 'suggested') === true }
  })
  if (field(value, 'status') === 'works' && models !== null) return { status: 'works', models }
  return { status: 'refused', why: readRefusal(value) }
}

/** What an account can do at this time: a quota the hub asks about again is not over any more. */
export function stateNow({ state, since, until }: OwnAccount, now: number): OwnState {
  if (state !== 'quota-over') return state
  const end = quotaEndOf({ since, until })
  return end !== null && end <= now ? 'unknown' : state
}

/** One of their models in the list of who answers. */
export interface OwnChoice {
  readonly id: string
  readonly label: string
  /** The name of the account. */
  readonly own: string
  readonly why: 'own-key-refused' | 'own-quota-over' | null
}

/** The models the person ticked. None while the accounts are turned off. */
export function ownChoices(own: OwnAccounts | null, now: number): readonly OwnChoice[] {
  if (own === null || !own.allowed) return []
  return own.accounts.flatMap((account) => {
    const state = stateNow(account, now)
    const why = state === 'key-refused' || state === 'quota-over' ? (`own-${state}` as const) : null
    return account.models.flatMap(({ id, label, picked }) =>
      picked ? [{ id, label, own: account.name, why }] : [],
    )
  })
}

/** Why none of the accounts can be used. */
export type StoppedWhy = 'turned-off' | 'not-for-you'
export const stoppedWhy = ({ mayUse }: Pick<OwnAccounts, 'mayUse'>): StoppedWhy =>
  mayUse ? 'turned-off' : 'not-for-you'

/** Why the model of a chat cannot answer, when it is of an account of the person. */
export type OwnTrouble =
  | { readonly kind: 'key-refused' | 'quota-over'; readonly account: OwnAccount }
  | { readonly kind: 'removed' | StoppedWhy; readonly name: string }

export interface OwnedPick {
  readonly id: string
  /** The name of the account it was picked from; absent = none of theirs, or it was not known. */
  readonly own?: string
}

/** `null`: nothing is known to be wrong with it. Never said before the hub has told the accounts. */
export function troubleOf(
  pick: 'auto' | OwnedPick | null,
  own: OwnAccounts | null,
  now: number,
): OwnTrouble | null {
  if (pick === null || pick === 'auto' || own === null) return null
  const account = own.accounts.find(({ models }) => models.some(({ id }) => id === pick.id))
  if (account === undefined) {
    if (pick.own === undefined) return null
    if (own.accounts.some(({ name }) => name === pick.own)) return null
    return { kind: own.allowed ? 'removed' : stoppedWhy(own), name: pick.own }
  }
  if (!own.allowed) return { kind: stoppedWhy(own), name: account.name }
  const state = stateNow(account, now)
  return state === 'key-refused' || state === 'quota-over' ? { kind: state, account } : null
}

/** How many of these chats answer with a model of the account. */
export function chatsUsing(
  { models }: Pick<OwnAccount, 'models'>,
  chats: readonly { readonly model: { readonly id: string } | null }[],
): number {
  const ids = new Set(models.map(({ id }) => id))
  return chats.filter(({ model }) => model !== null && ids.has(model.id)).length
}
