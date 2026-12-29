/**
 * Timelapse delivery — a finished render, turned into ORDINARY outbox rows.
 *
 * The operator's constraint, verbatim: *"il modello di invio deve essere lo
 * stesso delle detection rules, niente da reinventare per quanto riguarda
 * l'invio ai notifiers"* [the sending model must be the same as the detection rules, nothing to reinvent regarding sending to the notifiers]. So this module builds `NcOutboxEnqueueInput`s and
 * stops. Everything after that is the path a detection rule already takes:
 * the durable row, the drain loop's backoff, `NcDispatcher`, the degrade
 * engine, `notification-output.send`. There is no timelapse notifier, no
 * timelapse send, no second delivery leg to keep in sync.
 *
 * Pure — no clock, no store, no I/O. `generatedAt` and the coverage figure are
 * supplied by the caller.
 *
 * Two decisions worth the words:
 *
 *  - `recordId` is `timelapse:<deviceId>:<windowEndMs>`. The outbox dedup key
 *    is `(ruleId, recordId, targetId)`, so THAT is what makes a retry safe: a
 *    second attempt at the same closed window re-enqueues nothing, whatever
 *    the row's status. A timestamp-based id would double-send the moment a
 *    render was retried.
 *
 *  - The video rides as an artifact URL, never as bytes. The outbox row is
 *    durable JSON in SQLite; an mp4 on it would be a multi-megabyte row
 *    rewritten on every delivery attempt.
 */

import type {
  IScopedLogger,
  NcRuleTarget,
  NcTargetOverrides,
  NotificationOpensOn,
  TimeSite,
  TimelapseTemplate,
} from '@dominevo/types'
import {
  DEFAULT_TIMELAPSE_PREVIEW_TEXT,
  keepInFrontField,
  notificationTextClosed,
} from '@dominevo/types'
import { ncClockText } from '../clock-text.js'
import {
  closedMoreWords,
  drawnContent,
  type NcDrawnMessage,
  type NcRowDrawing,
  rowDrawing,
} from '../drawn-content.js'
import { renderTemplate } from '../dispatcher.js'
import { hourText } from '../hour-text.js'
import { escapeLiteralMarkup, holdVars, templatePlaceholders } from '../render-template.js'
import type { NcOutboxEnqueueInput, NcOutboxPayload } from '../outbox.js'
import { targetDelivery, targetsInSchedule } from '../target-settings.js'
import type { NcTextCatalog } from '../text-catalog.js'
import { type DetectionCounts, detectionTemplateVars } from './detection-counts.js'
import type { DetectionMoment } from './detection-moments.js'
import type { FootageCoverage } from './footage-coverage.js'
import {
  TIMELAPSE_BODY_KEYS,
  timelapseBlocks,
  type TimelapseFacts,
  timelapseText,
} from './timelapse-content.js'
import type { ClosedWindow } from './window-bounds.js'

/** What a caller that counted nothing looks like — so `{{detections}}` renders
 *  `0` and `{{detectionSummary}}` renders empty, never the literal braces. */
const NO_DETECTIONS: DetectionCounts = { total: 0, byClass: {}, classes: [] }

/** The rendered video, named by its id in the hub `artifacts` store. */
export interface TimelapseArtifactRef {
  readonly artifactId: string
  readonly mime: string
  readonly name: string
}

export const TIMELAPSE_RULE_KIND = 'timelapse'

export interface TimelapseDeliveryInput {
  /**
   * Every word this delivery can print, in the hub's language AT ENQUEUE.
   *
   * The timelapse is the one notification rendered before the row is written
   * rather than at send time, and that is deliberate: the row's `template` is
   * what the dispatcher reads, so the frozen row says exactly what will be
   * delivered — a property worth keeping, because a night's video is the one
   * notification an operator goes back and checks against history. The
   * consequence, stated rather than discovered: the LANGUAGE is frozen at
   * enqueue too. A hub switched from Italian to English at midnight delivers
   * the 23:00 window in Italian.
   */
  readonly texts: NcTextCatalog
  readonly ruleId: string
  readonly ruleName: string
  readonly deviceId: number
  /** Display name, already resolved (never the id). */
  readonly deviceName: string
  readonly window: ClosedWindow
  readonly targets: readonly NcRuleTarget[]
  /** Target ids the rule owner opted out of (same semantics as `NcRule`). */
  readonly disabledTargetIds?: readonly string[]
  readonly priority: number
  /** Keep it in front on a phone for so long (planning#1636); absent or 0 = no. */
  readonly keepInFrontMin?: number
  /** What the opened notification shows first (planning#1715); absent = its first attachment. */
  readonly opensOn?: NotificationOpensOn
  /** Per-target settings (D1032); `logger` names a target skipped by its own schedule. */
  readonly targetOverrides?: NcTargetOverrides
  readonly logger: IScopedLogger
  /** The site a target's own schedule reads its season / holiday from (planning#1137). */
  readonly site?: TimeSite | undefined
  readonly coverage: FootageCoverage
  /** Absent when the render produced no reachable link — still delivered. */
  readonly artifact?: TimelapseArtifactRef
  /**
   * Captioned still for the notification card, published on the same artifact
   * plane as {@link TimelapseDeliveryInput.artifact}.
   *
   * The operator's ask, verbatim: the timelapse must carry a preview image
   * *"come per le altre rule"* [as for the other rules]. Independent of the video: a preview that could
   * not be produced never costs the video, and vice versa.
   */
  readonly preview?: TimelapseArtifactRef
  /**
   * Tap-through link to the rendered video.
   *
   * Distinct from {@link TimelapseDeliveryInput.artifact}, and both are worth
   * having: an ATTACHMENT is fetched by the notifier BACKEND (so it must be
   * publicly reachable), while `clickUrl` is opened by the RECIPIENT, in an
   * app or browser where they already hold a session. The export's own
   * download route is served `access: 'authenticated'`, which makes it a
   * perfectly good `clickUrl` and a useless attachment URL.
   */
  readonly clickUrl?: string
  readonly exportId: string
  /** How many dense ranges the plan carried (0 when uniform). */
  readonly denseRanges: number
  readonly generatedAt: number
  readonly template?: TimelapseTemplate
  /**
   * What the window CONTAINED, per class — aggregated from the tracks the
   * render already fetched for its dense plan (never a second query).
   *
   * Absent behaves as "nothing counted": the placeholders still resolve (to `0`
   * and to the empty string) and the derived body says they are not known. Absent is
   * therefore always safe, which matters because a durable outbox row enqueued
   * by an older build carries no counts.
   */
  readonly detections?: DetectionCounts
  /** False when a read of the detections failed: `detections` is then less than the window held. */
  readonly detectionsRead?: boolean
  /** Nothing was detected and nobody knows that detection was on: no count is claimed. */
  readonly unwatched?: boolean
  /** When things happened, from the same subjects as `detections`. */
  readonly moments?: readonly DetectionMoment[]
  /** The counts of the same hours of the day before; absent = not known. */
  readonly previous?: DetectionCounts
  /** The zone the window is told in (the rule's). Absent = the host's. */
  readonly timezone?: string
}

/** What {@link timelapsePreviewText} needs, and no more. */
export interface TimelapsePreviewTextInput {
  readonly deviceId: number
  readonly deviceName: string
  readonly ruleName?: string
  readonly window?: ClosedWindow
  readonly timezone?: string
  /** The rule's caption. Absent ⇒ the default; `''` ⇒ no caption. */
  readonly text?: string
}

/** Template vocabulary. Deliberately the same NAMES the rule templates use
 *  (`camera`, `rule`, `time`) plus the timelapse-only ones.
 *
 * Exported as `timelapseTemplateVars` — not just an implementation detail of
 * {@link buildTimelapseOutboxInputs} — so the parity spec
 * (`template-var-parity.spec.ts`) can assert this map directly against the
 * catalog, the same way `buildTemplateVars` is asserted for rule rows. */
export function timelapseTemplateVars(
  input: TimelapseDeliveryInput,
): Readonly<Record<string, string>> {
  const deviceName = input.deviceName
  return {
    device: deviceName,
    rule: input.ruleName,
    from: hourText(input.window.startMs, input.timezone),
    to: hourText(input.window.endMs, input.timezone),
    // In the NOTIFICATION language, exactly like the rule family's `{{time}}`
    // (`buildTemplateVars`) — the catalog declares ONE `time` for all three
    // families, so the three producers must mean the same thing by it.
    time: ncClockText(input.texts.language, input.generatedAt),
    coverage: String(input.coverage.percent),
    events: String(input.denseRanges),
    // `detections`, `detectionSummary`, `count_<class>` — one vocabulary for
    // title, body and preview text alike. `detectionSummary` is a COMPOSITE:
    // built from the class fragments and the language's own conjunction, then
    // injected here as a plain string.
    // A failed read has no count, not a count of 0 (D393): what came back before it is a part.
    ...(input.detectionsRead === false
      ? { detections: '', detectionSummary: '' }
      : detectionTemplateVars(input.texts, input.detections ?? NO_DETECTIONS)),
    ...(input.unwatched === true ? { detections: '' } : {}),
  }
}

/** The placeholders of the counts: a body that says them needs no figures under it. */
const saysCounts = (body: string): boolean =>
  templatePlaceholders(body).some(
    (name) => name === 'detections' || name === 'detectionSummary' || name.startsWith('count_'),
  )

const factsOf = (input: TimelapseDeliveryInput): TimelapseFacts => ({
  window: input.window,
  ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
  coveragePercent: input.coverage.percent,
  counts: input.detectionsRead === false ? null : (input.detections ?? null),
  ...(input.unwatched === undefined ? {} : { unwatched: input.unwatched }),
  moments: input.moments ?? [],
  ...(input.previous === undefined ? {} : { previous: input.previous }),
})

/** Per-target params with the derived `clickUrl` filled in where absent. */
function paramsFor(
  params: Readonly<Record<string, unknown>> | undefined,
  clickUrl: string | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (clickUrl === undefined) return params
  if (params === undefined) return { clickUrl }
  if (typeof params['clickUrl'] === 'string') return params
  return { ...params, clickUrl }
}

/**
 * The caption for the preview frame, resolved.
 *
 * Lives here rather than in the renderer because it needs the DISPLAY NAME and
 * the same `{{var}}` vocabulary the title and body use — one templating
 * dialect for the whole notification, not two.
 *
 * An empty string is a real answer ("the frame, no caption") and is preserved;
 * only an ABSENT `text` falls back to {@link DEFAULT_TIMELAPSE_PREVIEW_TEXT}.
 */
export function timelapsePreviewText(input: TimelapsePreviewTextInput): string {
  const deviceName = input.deviceName
  const vars: Record<string, string> = {
    device: deviceName,
    ...(input.ruleName !== undefined ? { rule: input.ruleName } : {}),
    ...(input.window !== undefined
      ? {
          from: hourText(input.window.startMs, input.timezone),
          to: hourText(input.window.endMs, input.timezone),
        }
      : {}),
  }
  const template = input.text ?? DEFAULT_TIMELAPSE_PREVIEW_TEXT
  // `renderTemplate` answers null for a blank template — which is exactly the
  // "no caption" answer, so it collapses to the empty string rather than to
  // the default.
  return renderTemplate(template, vars) ?? ''
}

interface RowTexts {
  readonly title: string
  readonly body: string
  readonly drawing: NcRowDrawing
}

/**
 * The drawing beside the hub's own text. It stands for the text once opened, unless something of
 * it is cut, or the operator worded a text of the catalog: his words may say more than is drawn.
 */
function ownDrawing(
  texts: NcTextCatalog,
  body: string,
  drawn: NcDrawnMessage | undefined,
): NcRowDrawing {
  if (drawn?.closed === undefined || TIMELAPSE_BODY_KEYS.some((key) => texts.isEdited(key))) {
    return rowDrawing({ ...drawn, closed: undefined, besideBody: true })
  }
  return rowDrawing({ ...drawn, closed: notificationTextClosed(body, closedMoreWords(texts)) })
}

/** Stable, retry-safe outbox record id for one (device, closed window). */
function timelapseRecordId(deviceId: number, windowEndMs: number): string {
  return `timelapse:${deviceId}:${windowEndMs}`
}

/**
 * One outbox row per (still-enabled) target.
 *
 * @returns rows ready for `NcOutbox.enqueue` — never sent from here.
 */
export function buildTimelapseOutboxInputs(
  input: TimelapseDeliveryInput,
): readonly NcOutboxEnqueueInput[] {
  const vars = timelapseTemplateVars(input)
  const optedOut = new Set(input.disabledTargetIds ?? [])
  // See `buildSummaryOutboxInputs`: only the operator's own markup may reach the
  // dispatcher's device-template pass; every value and catalog sentence stays hidden.
  const held = holdVars(vars)
  // A target's own texts replace the rule's for that target only (D1032).
  const facts = factsOf(input)
  const derived = timelapseText(input.texts, facts, vars)
  const drawn = (counted: boolean): NcDrawnMessage | undefined =>
    drawnContent({
      logger: input.logger,
      texts: input.texts,
      deviceId: input.deviceId,
      meta: { ruleId: input.ruleId, message: 'timelapse' },
      blocks: () => timelapseBlocks(input.texts, facts, { counted }),
    })
  const ours = ownDrawing(input.texts, derived, drawn(false))
  const textsFor = (template: TimelapseTemplate | undefined): RowTexts => {
    const written = renderTemplate(template?.body, held, { keepLiteralHeld: true })
    return {
      title:
        renderTemplate(template?.title, held, { keepLiteralHeld: true }) ??
        escapeLiteralMarkup(input.texts.text({ key: 'timelapse.title', vars })),
      body: written ?? escapeLiteralMarkup(derived),
      drawing:
        written === null
          ? ours
          : // The author's words are shown, and the drawing under them (D1230).
            rowDrawing({
              ...drawn(saysCounts(template?.body ?? '')),
              closed: undefined,
              besideBody: true,
            }),
    }
  }
  const rule = {
    id: input.ruleId,
    name: input.ruleName,
    priority: input.priority,
    opensOn: input.opensOn,
    targetOverrides: input.targetOverrides,
  }
  const recordId = timelapseRecordId(input.deviceId, input.window.endMs)
  const artifacts = [
    ...(input.preview !== undefined ? [{ mediaType: 'image' as const, ...input.preview }] : []),
    ...(input.artifact !== undefined ? [{ mediaType: 'video' as const, ...input.artifact }] : []),
  ]

  const enabled = input.targets.filter((t) => !optedOut.has(t.targetId))
  const scheduled = targetsInSchedule(
    input.logger,
    rule,
    enabled,
    input.window.endMs,
    input.deviceId,
    input.site,
  )
  return scheduled.map((target) => {
    const own = targetDelivery(rule, target)
    const { title, body, drawing } = textsFor(
      own.texts === undefined ? input.template : { ...input.template, ...own.texts },
    )
    const params = paramsFor(own.params, input.clickUrl)
    const payload: NcOutboxPayload = {
      ruleName: input.ruleName,
      delivery: 'timelapse',
      priority: own.priority,
      ...keepInFrontField(input.keepInFrontMin),
      ...(own.settings !== undefined ? { targetSettings: own.settings } : {}),
      // `{{var}}` is filled in here; the dispatcher renders the operator's device
      // templates in what is left, then restores the hidden literal braces.
      template: { title, body },
      ...drawing,
      // A timelapse owns no event and no track, so there is no media ladder
      // to climb. Asking for one would log "no still could be resolved" on
      // every single delivery — a real signal, turned into noise.
      media: 'none',
      // IMAGE FIRST. A notifier that shows one attachment shows the first,
      // and a card with a picture is the whole point of the preview; the
      // video is what the recipient taps through to.
      ...(artifacts.length > 0 ? { artifacts } : {}),
      // `clickUrl` rides the per-target passthrough because that is where
      // `pickParams` already reads it from — no new dispatcher field. A
      // value the operator set on the target WINS: he chose it, and the
      // derived link is only a default.
      ...(params !== undefined ? { params } : {}),
      subject: {
        deviceId: input.deviceId,
        className: 'timelapse',
        zones: [],
        timestamp: input.window.endMs,
      },
    }
    return {
      ruleId: input.ruleId,
      targetId: target.targetId,
      deviceId: input.deviceId,
      recordKind: 'timelapse' as const,
      recordId,
      payload,
    }
  })
}
