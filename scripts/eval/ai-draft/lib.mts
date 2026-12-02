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
import { compareDraft } from '../../../packages/types/src/automation/draft/compare-draft.ts'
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

/** Does a rule draft say what the case expects? Names are free text and are not compared. */
export function ncRuleMatches(draft: unknown, expect: NcExpect, zoneIds: Readonly<Record<string, string>>): boolean {
  const parsed = NcDraftSchema.safeParse(draft)
  if (!parsed.success) return false
  const rule = parsed.data
  const c = rule.conditions
  const window = rule.schedule?.windows[0]
  const windowOk =
    expect.window === null
      ? window === undefined
      : window !== undefined &&
        same(window.days, expect.window.days) &&
        window.startMinute === expect.window.startHh * 60 + expect.window.startMm &&
        window.endMinute === expect.window.endHh * 60 + expect.window.endMm
  return (
    rule.delivery === expect.delivery &&
    rule.priority === expect.priority &&
    same(c.systemEvent?.deviceIds ?? c.devices ?? [], expect.deviceIds) &&
    same(c.classes ?? [], expect.classes) &&
    same(c.zones?.ids ?? [], expect.zones.map((z) => zoneIds[z] ?? z)) &&
    same(c.systemEvent?.kinds ?? [], expect.kinds) &&
    same(
      rule.targets.map((t) => t.targetId),
      expect.targetIds,
    ) &&
    windowOk
  )
}

// ── one case, the metrics, the report ──────────────────────────────────────

export interface DraftCaseResult {
  readonly kind: DraftKindName
  readonly id: string
  readonly lang: string
  readonly validFirst: boolean
  readonly validAfterRepair: boolean
  readonly semanticEqual: boolean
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

function equalsExpected(context: DraftEvalContext, c: DraftCase, draft: unknown): boolean {
  if (c.kind === 'automation') return compareDraft('automation', draft, c.expected) >= MATCH_THRESHOLD
  const expect = NcExpectSchema.parse(c.expected)
  return ncRuleMatches(draft, expect, context.nc.zoneIds ?? {})
}

export async function runDraftCase(context: DraftEvalContext, c: DraftCase): Promise<DraftCaseResult> {
  const started = Date.now()
  const result = await draftOf(context, c)
  const repaired = result.steps.some((s) => s.attempt > 0)
  return {
    kind: c.kind,
    id: c.id,
    lang: c.lang,
    validFirst: result.valid && !repaired,
    validAfterRepair: result.valid,
    semanticEqual: result.valid && equalsExpected(context, c, result.draft),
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
      : ['', '## Misses', '', ...misses.map((r) => `- ${r.kind}/${r.id}: ${r.issues[0] ?? 'valid but not what was asked'}`)]),
  ].join('\n')}\n`
}
