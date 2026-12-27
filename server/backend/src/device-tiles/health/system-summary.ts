/** The system at a glance, for an administrator (planning#1667). Pure: each part stands alone. */
import {
  type NcStandingState,
  type NodeDirectory,
  SYSTEM_SUMMARY_WORST_MAX,
  type SystemSummary,
  type SystemSummaryPart,
  type SystemSummaryStorage,
  type SystemSummaryWorst,
} from '@dominevo/types'
import type { JudgedFamilies, JudgedFamily } from './device-attention.js'
import { fullestFirst, fullestSpace, type StorageClassSpace } from './storage-space.js'
import { widgetText } from './widget-text.js'

export interface SystemSummaryInput {
  readonly families: JudgedFamilies
  readonly standing: NcStandingState | null
  readonly directory: NodeDirectory | null
  readonly storage: readonly StorageClassSpace[] | null
}

type Parts = Omit<Extract<SystemSummary, { status: 'ok' }>, 'status' | 'checkedAt' | 'freshUntil'>

const NOT_KNOWN: SystemSummaryPart = { state: 'unknown', count: null, unread: null, worst: [] }

/** What most rows do not have. */
const PLAIN = { item: null, version: null, level: null, since: null } as const

interface PartFacts {
  readonly count: number
  /** How many could not be read; `null` = how many are missing is not known. */
  readonly unread: number | null
  /** Was anything of it read and judged? */
  readonly anyJudged: boolean
  readonly worst: readonly SystemSummaryWorst[]
}

/**
 * The one rule of every part. Something wrong is `attention`, however much was not read. Nothing
 * wrong is `fine` when something was read and it is known how much was not (`unread` says it), or
 * when there is nothing to read. Else nobody may say it is well: `unknown`, without a count.
 */
function partOf({ count, unread, anyJudged, worst }: PartFacts): SystemSummaryPart {
  if (count > 0) {
    return { state: 'attention', count, unread, worst: worst.slice(0, SYSTEM_SUMMARY_WORST_MAX) }
  }
  const open = unread === null || (unread > 0 && !anyJudged)
  return open
    ? { state: 'unknown', count: null, unread, worst: [] }
    : { state: 'fine', count: 0, unread, worst: [] }
}

export function systemSummary(input: SystemSummaryInput): Parts {
  const { families } = input
  return {
    batteries: familyPart(families.batteries),
    consumables: familyPart(families.consumables),
    offline: familyPart(families.offline),
    nodesDown: nodesPart(input),
    updates: updatesPart(input.standing),
    storage: storagePart(input.storage),
  }
}

function familyPart(judged: JudgedFamily | null): SystemSummaryPart {
  if (judged === null || judged.family.state === 'unread') return NOT_KNOWN
  const { total, unread, rows } = judged.family
  return partOf({
    count: total,
    unread,
    anyJudged: judged.judged > 0,
    worst: rows.map(({ name, item, level, word, since }) => ({
      ...PLAIN,
      name,
      item,
      level,
      word,
      since,
    })),
  })
}

function nodesPart({ directory, standing }: SystemSummaryInput): SystemSummaryPart {
  if (directory === null) return NOT_KNOWN
  const since = downSinceOf(standing)
  const down = directory.nodes
    .filter(({ isOnline }) => !isOnline)
    .map(({ id, name }) => ({
      ...PLAIN,
      name: widgetText(name),
      word: 'offline' as const,
      since: since(id),
    }))
    .toSorted(
      (a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || a.name.localeCompare(b.name),
    )
  // No history was read: a node that is down may be missing, and how many is not known.
  return partOf({
    count: down.length,
    unread: directory.complete ? 0 : null,
    anyJudged: directory.nodes.length > 0,
    worst: down,
  })
}

/** Since when a node is down, as the notifications hold it. */
export function downSinceOf(standing: NcStandingState | null): (nodeId: string) => number | null {
  const since = new Map((standing?.nodesDown ?? []).map((row) => [row.nodeId, row.since]))
  return (nodeId) => since.get(nodeId) ?? null
}

/** One update is one package at one version, on however many nodes it waits. */
function updatesPart(standing: NcStandingState | null): SystemSummaryPart {
  const updates = standing?.updates
  if (updates == null) return NOT_KNOWN
  const names = new Map(
    // A failed one first: it does not go away by waiting.
    updates
      .toSorted((a, b) => Number(b.failed) - Number(a.failed))
      .map(({ name, version, failed, since }) => [
        JSON.stringify([name, version, failed]),
        {
          ...PLAIN,
          name: widgetText(name),
          version: version === null ? null : widgetText(version),
          word: failed ? ('failed' as const) : ('waiting' as const),
          since,
        },
      ]),
  )
  return partOf({ count: names.size, unread: 0, anyJudged: true, worst: [...names.values()] })
}

function storagePart(classes: readonly StorageClassSpace[] | null): SystemSummaryStorage {
  if (classes === null) return { ...NOT_KNOWN, ...fullestSpace([]) }
  const nearlyFull = new Map<string, SystemSummaryWorst>()
  for (const { disks, name, word, usedPercent } of fullestFirst(classes)) {
    // Two classes on the same disks are one thing to look at.
    if (word === null || nearlyFull.has(disks)) continue
    const level = usedPercent === null ? null : { value: usedPercent, unit: '%' }
    nearlyFull.set(disks, { ...PLAIN, name, level, word })
  }
  const part = partOf({
    count: nearlyFull.size,
    unread: classes.reduce((sum, one) => sum + one.unread, 0),
    anyJudged: classes.some(({ state }) => state !== 'unknown'),
    worst: [...nearlyFull.values()],
  })
  return { ...part, ...fullestSpace(classes) }
}
