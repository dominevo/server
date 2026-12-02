/**
 * The staged-draft benchmark (#375, #747), as a library. It drives the SAME
 * runners the hub serves (`runAutomationDraft`, `runNcRuleDraft`) over a
 * `StageGenerate` the caller supplies, against a fixture site, and scores:
 *
 *   valid-first      the draft passed validation with no repair round
 *   valid-after-fix  the draft passed validation, repairs included
 *   semantic-equal   the draft says what the case expects
 *
 * Nothing here calls a model on its own. `hubGenerate` does, through a stored
 * LLM profile, and only when a person runs `run.mts` with `--hub`; the specs
 * use scripted generates.
 */
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { compareDraft, diffDraft } from '../../../packages/types/src/automation/draft/compare-draft.ts'
import {
  type DraftSite,
  DraftSiteSchema,
} from '../../../packages/types/src/automation/draft/draft-types.ts'
import { runAutomationDraft } from '../../../packages/types/src/automation/draft/staged/automation-stages.ts'
import {
  type NcRuleSite,
  runNcRuleDraft,
} from '../../../packages/types/src/automation/draft/staged/nc-rule-stages.ts'
import {
  EMPTY_REPLY_ISSUE,
  type StageGenerate,
  type StagedResult,
} from '../../../packages/types/src/automation/draft/staged/stage-runner.ts'
import { LlmGenerateResultSchema } from '../../../packages/types/src/capabilities/llm-shared.ts'
import { LocaleSchema } from '../../../packages/types/src/i18n/locales.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..', '..', '..')
const HUB_SCRIPT = path.join(REPO_ROOT, 'scripts', 'hub', 'hub.mjs')
/** The automation score above which a draft counts as "says what was meant". */
export const MATCH_THRESHOLD = 0.9
export const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'test-output', 'ai-draft')

export type DraftKindName = 'automation' | 'nc-rule'
export const DRAFT_KIND_NAMES: readonly DraftKindName[] = ['automation', 'nc-rule']

// ── fixtures ───────────────────────────────────────────────────────────────

const AutomationCaseSchema = z.object({
  id: z.string(),
  lang: LocaleSchema,
  description: z.string(),
  entity: z.unknown(),
})

const NcExpectSchema = z.object({
  delivery: z.enum(['immediate', 'track-end', 'system-event']),
  name: z.string(),
  priority: z.number().int(),
  deviceIds: z.array(z.number().int()),
  classes: z.array(z.string()),
  zones: z.array(z.string()),
  kinds: z.array(z.string()),
  targetIds: z.array(z.string()),
  window: z
    .object({
      days: z.array(z.number().int()),
      startHh: z.number().int(),
      startMm: z.number().int(),
      endHh: z.number().int(),
      endMm: z.number().int(),
    })
    .nullable(),
})
export type NcExpect = z.infer<typeof NcExpectSchema>

const NcCaseSchema = z.object({
  id: z.string(),
  lang: LocaleSchema,
  description: z.string(),
  expect: NcExpectSchema,
})

const NcSiteFileSchema = z.object({
  targets: z.array(z.object({ id: z.string(), name: z.string() })),
  zoneIds: z.record(z.string(), z.string()),
})

export interface DraftCase {
  readonly kind: DraftKindName
  readonly id: string
  readonly lang: string
  readonly description: string
  /** Automation: the expected entity. NC rule: the expected summary. */
  readonly expected: unknown
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(path.join(HERE, file), 'utf8'))
}

/** The site both kinds are drafted against (shared with the entity-draft benchmark). */
export function loadSite(): DraftSite {
  return DraftSiteSchema.parse(
    JSON.parse(
      readFileSync(path.join(HERE, '..', 'entity-draft', 'fixtures', 'site.json'), 'utf8'),
    ),
  )
}

export function loadNcSite(site: DraftSite = loadSite()): NcRuleSite {
  const file = NcSiteFileSchema.parse(readJson('fixtures/nc-site.json'))
  return { site, targets: file.targets, zoneIds: file.zoneIds }
}

export function loadCases(kinds: readonly DraftKindName[] = DRAFT_KIND_NAMES): readonly DraftCase[] {
  return kinds.flatMap((kind): readonly DraftCase[] =>
    kind === 'automation'
      ? z
          .array(AutomationCaseSchema)
          .parse(readJson('cases/automation.json'))
          .map((c) => ({ kind, id: c.id, lang: c.lang, description: c.description, expected: c.entity }))
      : z
          .array(NcCaseSchema)
          .parse(readJson('cases/nc-rule.json'))
          .map((c) => ({ kind, id: c.id, lang: c.lang, description: c.description, expected: c.expect })),
  )
}

// ── the model call ─────────────────────────────────────────────────────────

export interface HubGenerateOptions {
  readonly profileId: string
  /** The addon that owns the profiles (`llm` is a collection cap: a call without it is refused). */
  readonly llmAddonId?: string
  readonly server?: string
  readonly timeoutMs: number
}

function runHub(args: readonly string[], stdin: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [HUB_SCRIPT, ...args],
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error !== null) reject(new Error(`hub.mjs failed: ${stderr.trim() || error.message}`))
        else resolve(stdout)
      },
    )
    child.stdin?.end(stdin)
  })
}

/** `llm.generate` through a stored profile, as the consumer the action uses. */
export function hubGenerate(consumer: string, options: HubGenerateOptions): StageGenerate {
  return async (request) => {
    const input = {
      addonId: options.llmAddonId ?? DEFAULT_LLM_ADDON,
      profileId: options.profileId,
      consumer,
      system: request.system,
      prompt: request.prompt,
      jsonSchema: request.jsonSchema,
      temperature: request.temperature,
      reasoningEffort: request.reasoningEffort,
      maxTokens: request.maxTokens,
      timeoutMs: options.timeoutMs,
    }
    const server = options.server === undefined ? [] : ['--server', options.server]
    try {
      const out = await runHub(
        [...server, 'POST', 'llm.generate', '-'],
        JSON.stringify(input),
        options.timeoutMs + 30_000,
      )
      const result = LlmGenerateResultSchema.parse(JSON.parse(out))
      return result.ok
        ? { ok: true, text: result.text, truncated: result.truncated }
        : { ok: false, message: `[${result.code}] ${result.message}` }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
}

/** The provider of the LLM profiles (the `ai` addon). */
export const DEFAULT_LLM_ADDON = 'ai'
export const AUTOMATION_CONSUMER = 'bys-draft'
export const NC_RULE_CONSUMER = 'rule-draft'

// ── semantic comparison ────────────────────────────────────────────────────

function sorted<T>(values: readonly T[]): readonly T[] {
  return values.toSorted()
}

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
}

const NcDraftSchema = z.object({
  delivery: z.string(),
  priority: z.number(),
  conditions: z.object({
    devices: z.array(z.number()).optional(),
    classes: z.array(z.string()).optional(),
    zones: z.object({ ids: z.array(z.string()) }).optional(),
    systemEvent: z
      .object({ kinds: z.array(z.string()), deviceIds: z.array(z.number()).optional() })
      .optional(),
  }),
  schedule: z
    .object({
      windows: z.array(
        z.object({ days: z.array(z.number()), startMinute: z.number(), endMinute: z.number() }),
      ),
    })
    .optional(),
  targets: z.array(z.object({ targetId: z.string() })),
})

/** One field of a draft that is not what the case expects, as compact text. */
export interface FieldMiss {
  readonly field: string
  readonly expected: string
  readonly actual: string
}

function compact(value: unknown): string {
  if (value === undefined) return '(absent)'
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? 'undefined')
  return text.length > 120 ? `${text.slice(0, 117)}...` : text
}

function missOf(field: string, expected: unknown, actual: unknown): readonly FieldMiss[] {
  return JSON.stringify(expected) === JSON.stringify(actual)
    ? []
    : [{ field, expected: compact(expected), actual: compact(actual) }]
}

/** The fields where a rule draft is not what the case expects. Names are free text and priority is a judgement the description does not state: neither is compared. */
export function ncRuleMisses(draft: unknown, expect: NcExpect, zoneIds: Readonly<Record<string, string>>): readonly FieldMiss[] {
  const parsed = NcDraftSchema.safeParse(draft)
  if (!parsed.success) return [{ field: 'draft', expected: 'a rule', actual: 'not a rule shape' }]
  const rule = parsed.data
  const c = rule.conditions
  const window = rule.schedule?.windows[0]
  const wanted = expect.window
  const windowMisses =
    wanted === null
      ? missOf('schedule', null, window ?? null)
      : window === undefined
        ? missOf('schedule', wanted, null)
        : [
            ...missOf('schedule.days', sorted(wanted.days), sorted(window.days)),
            ...missOf('schedule.startMinute', wanted.startHh * 60 + wanted.startMm, window.startMinute),
            ...missOf('schedule.endMinute', wanted.endHh * 60 + wanted.endMm, window.endMinute),
          ]
  return [
    ...missOf('delivery', expect.delivery, rule.delivery),
    ...missOf('devices', sorted(expect.deviceIds), sorted(c.systemEvent?.deviceIds ?? c.devices ?? [])),
    ...missOf('classes', sorted(expect.classes), sorted(c.classes ?? [])),
    ...missOf('zones', sorted(expect.zones.map((z) => zoneIds[z] ?? z)), sorted(c.zones?.ids ?? [])),
    ...missOf('systemEvent.kinds', sorted(expect.kinds), sorted(c.systemEvent?.kinds ?? [])),
    ...missOf('targets', sorted(expect.targetIds), sorted(rule.targets.map((t) => t.targetId))),
    ...windowMisses,
  ]
}

/** Does a rule draft say what the case expects? */
export function ncRuleMatches(draft: unknown, expect: NcExpect, zoneIds: Readonly<Record<string, string>>): boolean {
  return ncRuleMisses(draft, expect, zoneIds).length === 0
}

// ── one case, the metrics, the report ──────────────────────────────────────

export interface DraftCaseResult {
  readonly kind: DraftKindName
  readonly id: string
  readonly lang: string
  readonly validFirst: boolean
  readonly validAfterRepair: boolean
  readonly semanticEqual: boolean
  /** For a valid draft that is not what the case expects: every differing field, one entry each. */
  readonly misses: readonly FieldMiss[]
  readonly calls: number
  /** Model calls that came back with no text (a reasoning model out of budget): a harness fault, not a wrong answer. */
  readonly emptyReplies: number
  readonly latencyMs: number
  readonly issues: readonly string[]
}

export interface DraftEvalContext {
  readonly site: DraftSite
  readonly nc: NcRuleSite
  readonly generateFor: (kind: DraftKindName) => StageGenerate
}

async function draftOf(context: DraftEvalContext, c: DraftCase): Promise<StagedResult> {
  const generate = context.generateFor(c.kind)
  return c.kind === 'automation'
    ? runAutomationDraft({ site: context.site, description: c.description, generate })
    : runNcRuleDraft({ input: context.nc, description: c.description, generate })
}

function missesOf(context: DraftEvalContext, c: DraftCase, draft: unknown): readonly FieldMiss[] {
  if (c.kind === 'automation') {
    if (compareDraft('automation', draft, c.expected) >= MATCH_THRESHOLD) return []
    return diffDraft('automation', draft, c.expected).map((d) => ({
      field: d.miss ? d.path : `${d.path} (knob)`,
      expected: compact(d.expected),
      actual: compact(d.actual),
    }))
  }
  return ncRuleMisses(draft, NcExpectSchema.parse(c.expected), context.nc.zoneIds ?? {})
}

export async function runDraftCase(context: DraftEvalContext, c: DraftCase): Promise<DraftCaseResult> {
  const started = Date.now()
  const result = await draftOf(context, c)
  const repaired = result.steps.some((s) => s.attempt > 0)
  const misses = result.valid ? missesOf(context, c, result.draft) : []
  return {
    kind: c.kind,
    id: c.id,
    lang: c.lang,
    validFirst: result.valid && !repaired,
    validAfterRepair: result.valid,
    semanticEqual: result.valid && misses.length === 0,
    misses,
    calls: result.steps.length,
    emptyReplies: result.steps.filter((st) => st.issues.some((i) => i.startsWith(EMPTY_REPLY_ISSUE))).length,
    latencyMs: Date.now() - started,
    issues: result.issues,
  }
}

export interface DraftMetrics {
  readonly cases: number
  readonly validFirst: number
  readonly validAfterRepair: number
  readonly semanticEqual: number
  readonly calls: number
  readonly emptyReplies: number
}

export function metricsOf(results: readonly DraftCaseResult[]): DraftMetrics {
  const n = results.length
  const share = (count: number): number => (n === 0 ? 0 : count / n)
  return {
    cases: n,
    validFirst: share(results.filter((r) => r.validFirst).length),
    validAfterRepair: share(results.filter((r) => r.validAfterRepair).length),
    semanticEqual: share(results.filter((r) => r.semanticEqual).length),
    calls: results.reduce((s, r) => s + r.calls, 0),
    emptyReplies: results.reduce((s, r) => s + r.emptyReplies, 0),
  }
}

export interface DraftReport {
  readonly label: string
  readonly overall: DraftMetrics
  readonly byKind: Readonly<Record<string, DraftMetrics>>
  readonly byLang: Readonly<Record<string, DraftMetrics>>
  readonly results: readonly DraftCaseResult[]
}

export async function runDraftEval(
  label: string,
  context: DraftEvalContext,
  cases: readonly DraftCase[],
  onCase?: (r: DraftCaseResult) => void,
): Promise<DraftReport> {
  const results: DraftCaseResult[] = []
  for (const c of cases) {
    const result = await runDraftCase(context, c)
    results.push(result)
    onCase?.(result)
  }
  const group = (key: (r: DraftCaseResult) => string): Record<string, DraftMetrics> =>
    Object.fromEntries(
      [...new Set(results.map(key))].map((k) => [k, metricsOf(results.filter((r) => key(r) === k))]),
    )
  return {
    label,
    overall: metricsOf(results),
    byKind: group((r) => r.kind),
    byLang: group((r) => r.lang),
    results,
  }
}

const pct = (v: number): string => `${(v * 100).toFixed(0)}%`

function byField(results: readonly DraftCaseResult[]): readonly string[] {
  const counts = new Map<string, number>()
  for (const m of results.flatMap((r) => r.misses)) {
    counts.set(m.field, (counts.get(m.field) ?? 0) + 1)
  }
  return [...counts].toSorted((a, b) => b[1] - a[1]).map(([field, n]) => `- \`${field}\`: ${n}`)
}

export function renderMarkdown(report: DraftReport): string {
  const row = (label: string, m: DraftMetrics): string =>
    `| ${label} | ${m.cases} | ${pct(m.validFirst)} | ${pct(m.validAfterRepair)} | ${pct(m.semanticEqual)} | ${m.calls} | ${m.emptyReplies} |`
  const misses = report.results.filter((r) => !r.semanticEqual)
  return `${[
    `# Staged draft benchmark — ${report.label}`,
    '',
    '| set | cases | valid first | valid after repair | semantic equal | model calls | empty replies |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...Object.entries(report.byKind).map(([k, m]) => row(k, m)),
    ...Object.entries(report.byLang).map(([k, m]) => row(`lang ${k}`, m)),
    row('**all**', report.overall),
    ...(misses.length === 0
      ? []
      : ['', '## Misses by field', '', ...byField(report.results), '', '## Misses', '', ...misses.flatMap((r) => [
            `- ${r.kind}/${r.id}: ${r.issues[0] ?? (r.misses.length === 0 ? 'valid but not what was asked' : `${r.misses.length} field(s) differ`)}`,
            ...r.misses.map((m) => `  - \`${m.field}\`: expected ${m.expected} / got ${m.actual}`),
          ]),
        ]),
  ].join('\n')}\n`
}
