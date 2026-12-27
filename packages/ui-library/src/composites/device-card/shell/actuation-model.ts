/**
 * How a device transition reads on the card: the field's vocabulary label,
 * the from → to the card would show, who asked, and whether the list was
 * answered. Pure — the section only renders what this returns.
 */
import {
  CAP_VOCABULARY_BY_NAME,
  CORE_BLOCK_ADDON_PREFIX,
  linkedTriggerParamsOf,
  type DevicePrincipal,
  type DeviceTransition,
  type TemplateInstance,
  type Locale,
  type TransitionActor,
  type TransitionFire,
  type TransitionRowOutcome,
  type TransitionValue,
  vocabActionIdFor,
  vocabTextFor,
} from '@dominevo/types'

/** How many transitions one page of the card asks for. */
export const ACTUATION_PAGE_SIZE = 30

export type ActuationPresence = 'pending' | 'present' | 'absent' | 'unknown'

/** Words the host translates. Counts are already numbers. */
export interface ActuationPhrases {
  readonly today: string
  readonly yesterday: string
  readonly on: string
  readonly off: string
  readonly unknown: string
  readonly device: string
  readonly user: string
  readonly automation: string
  readonly addon: string
  /** Template with `{{addon}}` and `{{principal}}`: the addon, then who it acted for. */
  readonly onBehalf: string
  /** `{{name}}` said yes to a change an assistant proposed. */
  readonly viaAssistant: string
  readonly scheduler: string
  readonly composition: string
  readonly node: string
  readonly ok: string
  readonly deviceOutcome: string
  readonly failed: string
  /** Template with `{{method}}`: a row that names a command, not a field. */
  readonly command: string
  /** Template with `{{source}}`: a linked trigger, by the device that fires it. */
  readonly trigger: string
  /** The field of a row that is a fire of the device's own event (a button press). */
  readonly event: string
  /** Template with `{{event}}` and `{{count}}`: one event fired several times in a burst. */
  readonly eventRepeated: string
  /** Template with `{{name}}` and `{{method}}`: who operated a device, by the name the device gave. */
  readonly principalNamed: string
  /** Template with `{{userRef}}` and `{{method}}`: the same, when no name was known. */
  readonly principalUser: string
  /** A lock user known only by slot: `{{userRef}}`. */
  readonly unnamedUser: string
  /** How the device was operated, per method; `unknown` also stands for a method this client does not know. */
  readonly principalMethod: Readonly<Record<DevicePrincipal['method'], string>>
}

/** The command stamped on a row that names no status field (`*`). */
const NO_FIELD = '*'

/** Names the ledger does not store. Missing means the generic word. */
export interface ActuationNameBook {
  readonly actionName: (actionId: string) => string | undefined
  readonly automationName: (automationId: string) => string | undefined
  readonly addonName: (addonId: string) => string | undefined
  /** An automation block by its runner id (`core-block-<id>`): its readable name and where it is edited. */
  readonly blockActor: (addonId: string) => ActuationBlockActor | undefined
}

export interface ActuationBlockActor {
  readonly label: string
  readonly href: string
}

export interface ActuationRowView {
  readonly id: string
  readonly absolute: string
  /** Local calendar day, `YYYY-MM-DD`: the key rows are grouped under. */
  readonly dayKey: string
  /** The day header: Today, Yesterday, or the localized date. */
  readonly dayLabel: string
  readonly field: string
  readonly change: string
  /** A command row's outcome (Done / Failed), shown beside the actor; null for a transition row. */
  readonly result: string | null
  readonly actor: string
  /** The lock user the row names (their name, else their slot), for the "by user" filter; null when it names none. */
  readonly userName: string | null
  /** What the "by user" chip says for `userName`: the name, or the unnamed-user wording for a bare slot. */
  readonly userLabel: string | null
  /** Where the actor is edited (an automation block); null when it has no page. */
  readonly actorHref: string | null
  /** HH:MM:SS: the row's exact time (the day is its header). */
  readonly time: string
  /** The detail block (ⓘ): everything the ledger knows about this change. */
  readonly details: ActuationDetails
  readonly outcome: TransitionRowOutcome
}

export interface ActuationDetails {
  /** Date and time down to the millisecond. */
  readonly exact: string
  readonly capability: string
  readonly field: string
  readonly from: string
  readonly to: string
  /** What the row says happened: `from → to`, or the event that fired. */
  readonly change: string
  /** The kind of actor (user, automation, device ...). */
  readonly actorKind: string
  /** The named actor: the user, the automation, the add-on. */
  readonly actorName: string
  /** The command that caused the change, with its arguments; null when none was matched. */
  readonly command: string | null
  readonly outcome: string
  readonly rowId: string
}

export type ActuationAsk =
  | { readonly status: 'pending' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ok'
      readonly count: number
      readonly nextCursor: string | null
    }

export type ActuationSectionView =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'skeleton' }
  | { readonly kind: 'unread' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'list'; readonly nextCursor: string | null }

type VocabLang = Locale

function vocabLang(locale: string): VocabLang {
  return locale.toLowerCase().startsWith('it') ? 'it' : 'en'
}

function stateOf(cap: string, field: string) {
  return CAP_VOCABULARY_BY_NAME[cap]?.state?.find((entry) => entry.field === field)
}

/** The vocabulary label of a status field, or the field name when it has none. */
export function actuationFieldLabel(cap: string, field: string, locale: string): string {
  const state = stateOf(cap, field)
  if (state === undefined) return field
  return vocabTextFor(vocabLang(locale)).text(state.label)
}

/**
 * A command in the operator's words: the vocabulary label of the action it
 * matches ("Turn on"), else the method name as the ledger stored it.
 */
export function actuationCommandLabel(
  cap: string,
  method: string,
  args: Readonly<Record<string, unknown>>,
  locale: string,
): string {
  const id = vocabActionIdFor(cap, method, args)
  const action =
    id === undefined ? undefined : CAP_VOCABULARY_BY_NAME[cap]?.actions?.find((a) => a.id === id)
  if (action === undefined) return method
  return vocabTextFor(vocabLang(locale)).text(action.label)
}

function formatNumber(value: number, unit: string | undefined): string {
  const text = Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10)
  if (unit === undefined || unit.length === 0) return text
  return unit.startsWith('°') ? `${text}${unit}` : `${text} ${unit}`
}

function formatSide(
  cap: string,
  field: string,
  value: TransitionValue,
  locale: string,
  phrases: ActuationPhrases,
): string {
  if (value === null) return phrases.unknown
  const state = stateOf(cap, field)
  if (typeof value === 'boolean' || (state?.kind === 'boolean' && (value === 0 || value === 1))) {
    return value === true || value === 1 ? phrases.on : phrases.off
  }
  if (typeof value === 'number') {
    return formatNumber(value, state?.kind === 'numeric' ? state.unit : undefined)
  }
  if (typeof value === 'string') {
    if (state?.kind === 'enum') {
      const match = state.values.find((entry) => entry.value === value)
      if (match !== undefined) return vocabTextFor(vocabLang(locale)).text(match.label)
    }
    return value
  }
  return JSON.stringify(value)
}

/** Who asked, in the operator's words. */
export function actuationActorLabel(
  actor: TransitionActor,
  names: ActuationNameBook,
  phrases: ActuationPhrases,
): string {
  switch (actor.kind) {
    case 'user':
      return actor.via === 'assistant'
        ? phrases.viaAssistant.replace('{{name}}', () => actor.username)
        : actor.username
    case 'action': {
      const byAction = names.actionName(actor.actionId)
      if (byAction !== undefined && byAction.length > 0) return byAction
      if (actor.automationId !== undefined) {
        const byAutomation = names.automationName(actor.automationId)
        if (byAutomation !== undefined && byAutomation.length > 0) return byAutomation
      }
      return phrases.automation
    }
    case 'addon': {
      if (actor.addonId.startsWith(CORE_BLOCK_ADDON_PREFIX)) {
        return names.blockActor(actor.addonId)?.label ?? phrases.automation
      }
      const named = names.addonName(actor.addonId)
      const addon =
        named !== undefined && named.length > 0
          ? named
          : actor.addonId.length > 0
            ? actor.addonId
            : phrases.addon
      const behalf = actor.onBehalf
      if (behalf === undefined) return addon
      const principal = behalf.principalName ?? behalf.principalId
      return phrases.onBehalf.replace('{{addon}}', addon).replace('{{principal}}', principal)
    }
    case 'scheduler':
      return actor.schedulerId.length > 0 ? actor.schedulerId : phrases.scheduler
    case 'composition':
      return actor.owner.length > 0 ? actor.owner : phrases.composition
    case 'node':
      return actor.nodeId.length > 0 ? actor.nodeId : phrases.node
    case 'device':
      return phrases.device
  }
}

function principalMethodLabel(method: string, phrases: ActuationPhrases): string {
  // A newer server may report a method this client has no word for.
  const known = Object.entries(phrases.principalMethod).find(([key]) => key === method)
  return known === undefined ? phrases.principalMethod.unknown : known[1]
}

/** Who the device says acted: "By Marco · PIN", "User 7 · PIN", or the method alone. */
export function actuationPrincipalLabel(
  principal: DevicePrincipal,
  phrases: ActuationPhrases,
): string {
  const method = principalMethodLabel(principal.method, phrases)
  if (principal.name !== null && principal.name.length > 0) {
    return phrases.principalNamed.replace('{{name}}', principal.name).replace('{{method}}', method)
  }
  if (principal.userRef !== null) {
    return phrases.principalUser
      .replace('{{userRef}}', principal.userRef)
      .replace('{{method}}', method)
  }
  return method
}

/** The user a principal names: the name, else the lock's slot; null when it names no one. */
function principalUserName(principal: DevicePrincipal): string | null {
  if (principal.name !== null && principal.name.trim().length > 0) return principal.name.trim()
  return principal.userRef
}

function principalUserLabel(principal: DevicePrincipal, phrases: ActuationPhrases): string | null {
  const key = principalUserName(principal)
  if (key === null) return null
  const named = principal.name !== null && principal.name.trim().length > 0
  return named ? key : phrases.unnamedUser.replace('{{userRef}}', key)
}

/** The distinct users the rows name, in order of first appearance (the rows arrive newest first). */
export function actuationUsers(rows: readonly ActuationRowView[]): readonly ActuationUser[] {
  const seen = new Map<string, string>()
  for (const row of rows) {
    if (row.userName !== null && !seen.has(row.userName))
      seen.set(row.userName, row.userLabel ?? row.userName)
  }
  return [...seen].map(([key, label]) => ({ key, label }))
}

/** One chip of the "by user" filter. */
export interface ActuationUser {
  readonly key: string
  readonly label: string
}

/** The rows a user operated; no user selected keeps every row. */
export function filterActuationsByUser(
  rows: readonly ActuationRowView[],
  user: string | null,
): readonly ActuationRowView[] {
  return user === null ? rows : rows.filter((row) => row.userName === user)
}

/** The principal a row carries: on its fire, or on a device actor. Old rows carry none. */
function principalOf(transition: DeviceTransition): DevicePrincipal | undefined {
  if (transition.fire?.principal !== undefined) return transition.fire.principal
  return transition.actor.kind === 'device' ? transition.actor.principal : undefined
}

function outcomeLabel(outcome: TransitionRowOutcome, phrases: ActuationPhrases): string {
  switch (outcome) {
    case 'ok':
      return phrases.ok
    case 'device':
      return phrases.deviceOutcome
    case 'failed':
      return phrases.failed
  }
}

export function actuationAbsoluteTime(at: number, locale: string): string {
  return new Date(at).toLocaleString(locale)
}

function clockParts(at: number): {
  readonly time: string
  readonly ms: string
} {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')
  return {
    time: `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`,
    ms: String(d.getMilliseconds()).padStart(3, '0'),
  }
}

/** HH:MM:SS of the local time. */
export function actuationTime(at: number): string {
  return clockParts(at).time
}

function dayKeyOf(at: number): string {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** The header a day's rows sit under: Today, Yesterday, else the localized date. */
export function actuationDayLabel(
  at: number,
  now: number,
  locale: string,
  phrases: ActuationPhrases,
): string {
  const key = dayKeyOf(at)
  if (key === dayKeyOf(now)) return phrases.today
  const before = new Date(now)
  before.setDate(before.getDate() - 1)
  if (key === dayKeyOf(before.getTime())) return phrases.yesterday
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()
  return new Date(at).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}

/** Full local date and time with milliseconds. */
export function actuationExactTime(at: number, locale: string): string {
  const { time, ms } = clockParts(at)
  return `${new Date(at).toLocaleDateString(locale)} ${time}.${ms}`
}

/** The kind of actor, in the operator's words. */
export function actuationActorKindLabel(actor: TransitionActor, phrases: ActuationPhrases): string {
  switch (actor.kind) {
    case 'user':
      return phrases.user
    case 'action':
      return phrases.automation
    case 'addon':
      return phrases.addon
    case 'scheduler':
      return phrases.scheduler
    case 'composition':
      return phrases.composition
    case 'node':
      return phrases.node
    case 'device':
      return phrases.device
  }
}

function commandText(transition: DeviceTransition): string | null {
  const command = transition.command
  if (command === undefined) return null
  const args = Object.keys(command.args).length === 0 ? '' : JSON.stringify(command.args)
  const call = `${command.method}(${args})`
  return command.error === undefined ? call : `${call} — ${command.error}`
}

/** A fire in the operator's words: the part that fired, the event, and how often in the burst. */
function fireText(fire: TransitionFire, phrases: ActuationPhrases): string {
  const event =
    fire.sourceId === undefined ? fire.eventType : `${fire.sourceId} · ${fire.eventType}`
  if (fire.count <= 1) return event
  return phrases.eventRepeated.replace('{{event}}', event).replace('{{count}}', String(fire.count))
}

/** One row, newest-friendly: the caller sorts. */
export function actuationRow(
  transition: DeviceTransition,
  now: number,
  locale: string,
  phrases: ActuationPhrases,
  names: ActuationNameBook,
): ActuationRowView {
  const from = formatSide(transition.capName, transition.field, transition.from, locale, phrases)
  const to = formatSide(transition.capName, transition.field, transition.to, locale, phrases)
  const fire = transition.fire
  const field =
    fire === undefined
      ? actuationFieldLabel(transition.capName, transition.field, locale)
      : phrases.event
  const change = fire === undefined ? `${from} → ${to}` : fireText(fire, phrases)
  const principal = principalOf(transition)
  const actor =
    principal === undefined
      ? actuationActorLabel(transition.actor, names, phrases)
      : actuationPrincipalLabel(principal, phrases)
  const command = transition.field === NO_FIELD ? transition.command : undefined
  const commandName =
    command === undefined
      ? undefined
      : actuationCommandLabel(transition.capName, command.method, command.args, locale)
  const actorHref =
    transition.actor.kind === 'addon'
      ? (names.blockActor(transition.actor.addonId)?.href ?? null)
      : null
  return {
    id: transition.id,
    time: actuationTime(transition.at),
    dayKey: dayKeyOf(transition.at),
    dayLabel: actuationDayLabel(transition.at, now, locale, phrases),
    details: {
      exact: actuationExactTime(transition.at, locale),
      capability: transition.capName,
      field,
      from,
      to,
      change,
      actorKind: actuationActorKindLabel(transition.actor, phrases),
      actorName: actor,
      command: commandText(transition),
      outcome: outcomeLabel(transition.outcome, phrases),
      rowId: transition.id,
    },
    absolute: actuationAbsoluteTime(transition.at, locale),
    field: commandName === undefined ? field : phrases.command.replace('{{method}}', commandName),
    change: commandName === undefined ? change : '',
    result: commandName === undefined ? null : outcomeLabel(transition.outcome, phrases),
    actor,
    userName: principal === undefined ? null : principalUserName(principal),
    userLabel: principal === undefined ? null : principalUserLabel(principal, phrases),
    actorHref,
    outcome: transition.outcome,
  }
}

/**
 * What the section is allowed to say. An absent capability is hidden.
 * Pending and a failed read are never "no actuations" — only an answered
 * empty page is.
 */
export function actuationSection(
  presence: ActuationPresence,
  ask: ActuationAsk | null,
): ActuationSectionView {
  if (presence === 'absent') return { kind: 'hidden' }
  if (presence === 'pending') return { kind: 'skeleton' }
  if (presence === 'unknown') return { kind: 'unread' }
  if (ask === null || ask.status === 'pending') return { kind: 'skeleton' }
  if (ask.status === 'error') return { kind: 'unread' }
  if (ask.count === 0) return { kind: 'empty' }
  return { kind: 'list', nextCursor: ask.nextCursor }
}

/** Pages concatenated, first occurrence kept, newest `at` first. Does not mutate. */
export function mergeActuationPages(
  pages: readonly (readonly DeviceTransition[])[],
): readonly DeviceTransition[] {
  const byId = new Map<string, DeviceTransition>()
  for (const page of pages) {
    for (const entry of page) {
      if (!byId.has(entry.id)) byId.set(entry.id, entry)
    }
  }
  return [...byId.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
}

function namedEntry(value: unknown): { readonly id: string; readonly name: string } | null {
  if (typeof value !== 'object' || value === null) return null
  if (!('id' in value) || !('name' in value)) return null
  const id = value.id
  const name = value.name
  if (typeof id !== 'string' || typeof name !== 'string' || name.length === 0) return null
  return { id, name }
}

/** `actions.list` as a name book. Anything that is not that list is empty. */
export function actionNamesFromList(data: unknown): ReadonlyMap<string, string> {
  if (!Array.isArray(data)) return new Map()
  const names = new Map<string, string>()
  for (const entry of data) {
    const named = namedEntry(entry)
    if (named !== null) names.set(named.id, named.name)
  }
  return names
}

/** `addons.list` as a name book (manifest id to display name). Anything else is empty. */
export function addonNamesFromList(data: unknown): ReadonlyMap<string, string> {
  if (!Array.isArray(data)) return new Map()
  const names = new Map<string, string>()
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null || !('manifest' in entry)) continue
    const named = namedEntry(entry.manifest)
    if (named !== null) names.set(named.id, named.name)
  }
  return names
}

function blockHref(blockId: string): string {
  return `/automations?tab=automations&block=${encodeURIComponent(blockId)}` // hub-path-ok: react-router path
}

/** The device ids a linked trigger watches, from its stored values. */
function triggerSourceIds(instance: TemplateInstance): readonly number[] {
  const params = linkedTriggerParamsOf(instance.values)
  if (params === null) return []
  return params.sources.flatMap((source) =>
    source.kind === 'detection' ? source.deviceIds : [source.deviceId],
  )
}

/**
 * Readable actors for `core-block-<id>` runner ids: a linked trigger is
 * "Trigger: <source device>" (its stored name when no source is known yet),
 * any other block is its own name. Ids the lists do not hold are absent.
 */
export function blockActorsFrom(
  blocks: unknown,
  triggers: readonly TemplateInstance[],
  sourceLabel: (deviceId: number) => string | undefined,
  triggerPhrase: string,
): ReadonlyMap<string, ActuationBlockActor> {
  const actors = new Map<string, ActuationBlockActor>()
  for (const [id, name] of actionNamesFromList(blocks)) {
    actors.set(`${CORE_BLOCK_ADDON_PREFIX}${id}`, {
      label: name,
      href: blockHref(id),
    })
  }
  for (const instance of triggers) {
    const labels = triggerSourceIds(instance)
      .map(sourceLabel)
      .filter((label): label is string => label !== undefined)
    const label =
      labels.length > 0 ? triggerPhrase.replace('{{source}}', labels.join(', ')) : instance.name
    actors.set(`${CORE_BLOCK_ADDON_PREFIX}${instance.blockId}`, {
      label,
      href: blockHref(instance.blockId),
    })
  }
  return actors
}
