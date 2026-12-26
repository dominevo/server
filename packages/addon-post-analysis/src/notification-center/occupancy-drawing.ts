/**
 * The row of an occupancy change with its drawing (planning#1627). It is drawn when it is sent, not
 * when it is queued: only then is it known whether the model looked at the picture.
 */
import { type IScopedLogger, notificationTextClosed } from '@dominevo/types'
import { bodyOverContent } from './body-over-content.js'
import { closedMoreWords, drawnContent, rowDrawing } from './drawn-content.js'
import {
  occupancyBlocks,
  type OccupancyFacts,
  type OccupancyVerdict,
  saysPlace,
} from './occupancy-content.js'
import { occupancyDebugBlock, type OccupancyDebugRow } from './occupancy-debug.js'
import type { NcOutboxEntry, NcOutboxOccupancySubject } from './outbox.js'
import { templatePlaceholders } from './render-template.js'
import type { NcRuleAiOutcome } from './rule-ai-analyst.js'
import type { NcTextCatalog } from './text-catalog.js'

/** The catalog text of an occupancy change nobody worded. */
export const OCCUPANCY_BODY_KEY = 'occupancy.body'

type OccupancyRowTimes = Pick<
  NcOutboxEntry['payload']['subject'],
  'className' | 'timestamp' | 'observedAt'
>

export function occupancyFacts(
  occupancy: NcOutboxOccupancySubject,
  { className, timestamp, observedAt }: OccupancyRowTimes,
  timezone?: string,
): OccupancyFacts {
  // A row that counts every object is filed under the name of the event, which is no class.
  const counted = occupancy.className ?? (className === 'occupancy' ? undefined : className)
  return {
    count: occupancy.count,
    capacity: occupancy.capacity,
    occupied: occupancy.occupied,
    atMs: observedAt ?? timestamp,
    ...(counted === undefined ? {} : { className: counted }),
    ...(occupancy.previousCount === undefined ? {} : { previousCount: occupancy.previousCount }),
    ...(occupancy.previousSinceMs === undefined
      ? {}
      : { previousSinceMs: occupancy.previousSinceMs }),
    ...(occupancy.recentChanges === undefined ? {} : { recentChanges: occupancy.recentChanges }),
    ...(timezone === undefined ? {} : { timezone }),
  }
}

/** Absent when no model looked, or it gave no answer: "no verdict" is never drawn as "no". */
function verdictOf(narration: NcRuleAiOutcome | null): OccupancyVerdict | undefined {
  if (narration?.agreed === undefined) return undefined
  return {
    agreed: narration.agreed,
    ...(narration.observedCount === undefined ? {} : { seen: narration.observedCount }),
    ...(narration.explanation === undefined ? {} : { reason: narration.explanation }),
  }
}

export interface OccupancyDrawingInput {
  readonly logger: IScopedLogger
  readonly texts: NcTextCatalog
  readonly narration: NcRuleAiOutcome | null
  /** The title and the body the row is sent with. */
  readonly title: string
  readonly body: string
  /** The zone or the camera. Drawn when the words shown with the drawing do not say it. */
  readonly place?: string
  /** What a target with `debugTools` is told besides; empty for any other. */
  readonly debug?: readonly OccupancyDebugRow[]
  /** The zone the hours are told in. Absent = the host's. */
  readonly timezone?: string
}

/** The row with what it draws; any other row, or one that cannot be drawn, as it is. */
export function withOccupancyDrawing(
  entry: NcOutboxEntry,
  {
    logger,
    texts,
    narration,
    title,
    body,
    place = '',
    debug = [],
    timezone,
  }: OccupancyDrawingInput,
): NcOutboxEntry {
  const { subject, template } = entry.payload
  const { occupancy } = subject
  if (occupancy === undefined) return entry
  const kind = bodyOverContent(texts, entry, OCCUPANCY_BODY_KEY)
  const ours = kind === 'list'
  // Words of the rule's author, or of the operator in the catalog, are shown with the drawing
  // under them: it leaves out what they say (D1230).
  const said = ours
    ? []
    : templatePlaceholders(template?.body ?? texts.raw(OCCUPANCY_BODY_KEY) ?? '')
  // A body of ours is hidden once opened, so only the title counts then.
  const shown = ours ? [title] : [title, body]
  const unsaid = shown.some((text) => saysPlace(text, place, texts.language)) ? '' : place
  // The summary among other words says all of the drawing but the debug rows.
  const debugOnly = kind === 'mixed' && debug.length > 0
  const drawn = drawnContent({
    logger,
    texts,
    deviceId: entry.deviceId,
    meta: { ruleId: entry.ruleId, message: 'occupancy' },
    blocks: () => {
      if (debugOnly) return [occupancyDebugBlock(texts, debug)]
      const drawing = occupancyBlocks(
        texts,
        occupancyFacts(occupancy, subject, timezone),
        verdictOf(narration),
        {
          count: said.includes('count') || said.includes('capacity'),
          // What the model wrote is always in a body of theirs.
          verdict: !ours,
        },
        unsaid,
      )
      if (debug.length === 0) return drawing
      return [...(drawing ?? []), occupancyDebugBlock(texts, debug)]
    },
  })
  if (drawn === undefined) return entry
  const drawing =
    ours && drawn.closed !== undefined
      ? { ...drawn, closed: notificationTextClosed(body, closedMoreWords(texts)) }
      : { content: drawn.content, ...(debugOnly ? { besideBody: true as const } : {}) }
  return { ...entry, payload: { ...entry.payload, ...rowDrawing(drawing) } }
}
