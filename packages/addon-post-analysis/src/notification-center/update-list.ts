/**
 * What a message about updates lists (planning#1607): one section per NODE, by the name the operator
 * gave it, and one row per package, which says how the update stands. The facts are frozen from the event's own fields; the words, drawn
 * and plain, are made from them here and nowhere else, so both have the same sections.
 */
import {
  fitNotificationList,
  type NotificationListBlock,
  type NotificationListRow,
  type NotificationListSection,
  type NotificationListTone,
  type NcSystemEventKind,
} from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'
import type { NcNodeUpdateFailure } from './update-rollout-store.js'

const HUB_NODE = 'hub'

/** What was updated. A node lists them in this order; `backup`, `addons`, `job` are steps of a job. */
const PARTS = ['server', 'shell', 'backup', 'addons', 'job', 'addon'] as const
export type NcUpdatePart = (typeof PARTS)[number]

/** How an update stands. A message that has several says them in this order. */
export const NC_UPDATE_OUTCOMES = ['available', 'updating', 'installed', 'failed'] as const
export type NcUpdateOutcome = (typeof NC_UPDATE_OUTCOMES)[number]

/** One package on one node. */
export interface NcUpdateFact {
  readonly nodeId: string
  /** The operator's name for the node when the event came in, else its id. */
  readonly nodeName: string
  readonly part: NcUpdatePart
  readonly packageName: string
  /** The short name the package declares, when it is known. */
  readonly displayName?: string
  readonly fromVersion?: string
  readonly toVersion?: string
  readonly outcome: NcUpdateOutcome
  /** Why it failed, when that is known. */
  readonly failure?: NcNodeUpdateFailure
  /** Set on a failure a state summary still reports: since when, in words. */
  readonly failedSince?: string
}

/** What of a state row an update is read from: the ledger's, or the row of a burst queued without facts. */
export interface NcUpdateState {
  readonly kind: NcSystemEventKind
  readonly packageName?: string
  readonly params: Readonly<Record<string, string>>
}

/** The update an open state stands for: one that is available, or one that failed. */
export function updateOfState(
  { kind, packageName, params }: NcUpdateState,
  node: { readonly id: string; readonly name: string },
): NcUpdateFact {
  const failed = kind === 'server-updated'
  const step = PARTS.find((part) => part === params['step'])
  const part =
    kind === 'addon-update-available'
      ? 'addon'
      : kind === 'wrapper-update-available'
        ? 'shell'
        : (step ?? 'server')
  const fromVersion = failed ? undefined : params['currentVersion']
  const toVersion = failed ? params['toVersion'] : params['latestVersion']
  const failure = failed ? failureOfState(params) : undefined
  return {
    nodeId: node.id,
    nodeName: node.name,
    part,
    packageName: packageName ?? params['packageName'] ?? '',
    ...(fromVersion !== undefined ? { fromVersion } : {}),
    ...(toVersion !== undefined ? { toVersion } : {}),
    outcome: failed ? 'failed' : 'available',
    ...(failure !== undefined ? { failure } : {}),
  }
}

function failureOfState(params: Readonly<Record<string, string>>): NcNodeUpdateFailure | undefined {
  const { reason, message, runningVersion } = params
  if (message !== undefined) return { reason: 'stopped', detail: message }
  if (reason === 'unconfirmed') return { reason }
  return reason === 'other-version' && runningVersion !== undefined
    ? { reason, runningVersion }
    : undefined
}

const TONES: Readonly<Record<NcUpdateOutcome, NotificationListTone>> = {
  available: 'info',
  updating: 'info',
  installed: 'success',
  failed: 'danger',
}

/** The same subject, each package under the readable name it declares. */
export function withPackageNames<T extends { readonly updates?: readonly NcUpdateFact[] }>(
  subject: T,
  nameOf: (packageName: string) => string | undefined,
): T {
  if (subject.updates === undefined) return subject
  const updates = subject.updates.map((fact) => {
    const displayName = nameOf(fact.packageName)
    return displayName === undefined ? fact : { ...fact, displayName }
  })
  return { ...subject, updates }
}

/**
 * One fact per package and node: the last one said is how it stands. A failure and an update that is
 * available are two facts, both still true: the one that failed is not the one that waits.
 */
export function latestUpdates<T extends NcUpdateFact>(facts: readonly T[]): readonly T[] {
  const standing = new Map<string, readonly T[]>()
  for (const fact of facts) {
    const key = JSON.stringify([fact.nodeId, fact.part, fact.packageName])
    const kept = (standing.get(key) ?? []).filter((earlier) => standBoth(earlier, fact))
    standing.set(key, [...kept, fact])
  }
  return [...standing.values()].flat()
}

function standBoth({ outcome: a }: NcUpdateFact, { outcome: b }: NcUpdateFact): boolean {
  return (a === 'failed' && b === 'available') || (a === 'available' && b === 'failed')
}

/** Rows under one heading. */
interface UpdateGroup {
  readonly name: string
  readonly rows: NotificationListRow[]
}

interface NodeUpdates {
  readonly name: string
  readonly own: readonly NcUpdateFact[]
}

/**
 * One group per node. What is available and what was installed are never under one heading
 * (planning#1678): a message with both has a group for each, and its rows name their node.
 */
function groupsOf(texts: NcTextCatalog, facts: readonly NcUpdateFact[]): readonly UpdateGroup[] {
  const nodes = perNode(texts, facts)
  const outcomes = new Set(nodes.flatMap(({ own }) => own.map(({ outcome }) => outcome)))
  if (!outcomes.has('available') || !outcomes.has('installed')) {
    return nodes.map(({ name, own }) => ({
      name,
      rows: own.map((fact) => rowOf(texts, fact, { inDetail: false, inBrief: nodes.length > 1 })),
    }))
  }
  return NC_UPDATE_OUTCOMES.filter((outcome) => outcomes.has(outcome)).map((outcome) => ({
    name: texts.text({ key: `update.group.${outcome}` }),
    rows: nodes
      .flatMap(({ own }) => own.filter((fact) => fact.outcome === outcome))
      .map((fact) => rowOf(texts, fact, { inDetail: true, inBrief: true })),
  }))
}

/** The hub first, then the nodes by name; the server first in its node, the rest as they came. */
function perNode(texts: NcTextCatalog, facts: readonly NcUpdateFact[]): readonly NodeUpdates[] {
  const updates = latestUpdates(facts)
  const byNode = new Map<string, readonly NcUpdateFact[]>()
  for (const fact of updates) {
    byNode.set(fact.nodeId, [...(byNode.get(fact.nodeId) ?? []), fact])
  }
  return [...byNode]
    .map(([id, own]) => ({ id, name: own[0]?.nodeName ?? id, own }))
    .toSorted(
      (a, b) =>
        Number(b.id === HUB_NODE) - Number(a.id === HUB_NODE) ||
        a.name.localeCompare(b.name, texts.language) ||
        a.id.localeCompare(b.id),
    )
    .map(({ name, own }) => ({
      name,
      own: own.toSorted((a, b) => PARTS.indexOf(a.part) - PARTS.indexOf(b.part)),
    }))
}

/** Where a row names its node, when its heading does not. */
interface RowNode {
  readonly inDetail: boolean
  readonly inBrief: boolean
}

function rowOf(texts: NcTextCatalog, fact: NcUpdateFact, node: RowNode): NotificationListRow {
  const value = versionsOf(fact)
  const state =
    fact.outcome === 'failed'
      ? failureText(texts, fact)
      : texts.text({ key: `update.outcome.${fact.outcome}` })
  const title =
    fact.part === 'addon'
      ? (fact.displayName ?? fact.packageName)
      : texts.text({ key: `update.part.${fact.part}` })
  return {
    title,
    detail: node.inDetail ? `${fact.nodeName}, ${state}` : state,
    ...(value !== undefined ? { value } : {}),
    // Its versions alone would read as an update that landed.
    ...(fact.outcome === 'failed'
      ? { brief: failedBrief(texts, node.inBrief ? `${title} (${fact.nodeName})` : title, fact) }
      : {}),
    tone: TONES[fact.outcome],
  }
}

/** "1.2.3 → 1.2.4", or "→ 1.2.4" when the version before is not known (D313). */
function versionsOf({ fromVersion, toVersion }: NcUpdateFact): string | undefined {
  if (toVersion === undefined || toVersion === '') return undefined
  return fromVersion === undefined || fromVersion === ''
    ? `→ ${toVersion}`
    : `${fromVersion} → ${toVersion}`
}

function failureText(texts: NcTextCatalog, { failure, failedSince }: NcUpdateFact): string {
  const failed =
    failedSince === undefined
      ? texts.text({ key: 'update.outcome.failed' })
      : texts.text({ key: 'update.outcome.failed.since', vars: { since: failedSince } })
  return failure === undefined ? failed : `${failed}: ${whyText(texts, failure)}`
}

/** What failed and why, in one line. */
function failedBrief(texts: NcTextCatalog, name: string, { failure }: NcUpdateFact): string {
  const failed = texts.text({ key: 'update.brief.failed', vars: { name } })
  return failure === undefined ? failed : `${failed}: ${whyText(texts, failure)}`
}

function whyText(texts: NcTextCatalog, failure: NcNodeUpdateFailure): string {
  if (failure.reason === 'stopped') return failure.detail
  return texts.text({
    key: `update.reason.${failure.reason}`,
    vars: failure.reason === 'other-version' ? { version: failure.runningVersion } : {},
  })
}

export function updateSections(
  texts: NcTextCatalog,
  facts: readonly NcUpdateFact[],
): NotificationListSection[] {
  return groupsOf(texts, facts).map(({ name, rows }) => ({ title: name, count: rows.length, rows }))
}

export function updateBlocks(
  texts: NcTextCatalog,
  facts: readonly NcUpdateFact[],
): NotificationListBlock[] | undefined {
  const list = fitNotificationList({ kind: 'list', sections: updateSections(texts, facts) })
  return list === undefined ? undefined : [list]
}

/** `{{list}}` of a message about updates. Nothing for a row queued before: it froze its own. */
export function updateListParam(
  texts: NcTextCatalog,
  updates: readonly NcUpdateFact[] | undefined,
): Readonly<Record<string, string>> {
  return updates === undefined ? {} : { list: updatesText(texts, updates) }
}

/** The same sections in plain words: the heading, then one bullet per package. */
export function updatesText(texts: NcTextCatalog, facts: readonly NcUpdateFact[]): string {
  return groupsOf(texts, facts)
    .flatMap(({ name, rows }) => [`${name}:`, ...rows.map((row) => `• ${lineOfRow(row)}`)])
    .join('\n')
}

function lineOfRow({ title, value, detail }: NotificationListRow): string {
  const what = value === undefined ? title : `${title} ${value}`
  return detail === undefined ? what : `${what} — ${detail}`
}
