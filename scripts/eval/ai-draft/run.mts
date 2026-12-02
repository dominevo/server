/**
 * Staged-draft benchmark runner (#375, #747). It calls a model only through a
 * stored hub LLM profile you name; run it against a development hub, never the
 * live one.
 *
 *   npx tsx scripts/eval/ai-draft/run.mts --profile <profileId> [--server <host>]
 *
 * Options: --llm-addon ai (the provider of the profiles, default ai)  --kinds automation,nc-rule  --limit N (per kind)  --timeout-ms 180000  --out <dir>
 * Writes <out>/<profile>.json and .md (default: test-output/ai-draft).
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import {
  AUTOMATION_CONSUMER,
  DEFAULT_OUT_DIR,
  DRAFT_KIND_NAMES,
  type DraftKindName,
  hubGenerate,
  loadCases,
  loadNcSite,
  loadSite,
  NC_RULE_CONSUMER,
  renderMarkdown,
  runDraftEval,
} from './lib.mts'

const { values } = parseArgs({
  options: {
    profile: { type: 'string' },
    server: { type: 'string' },
    'llm-addon': { type: 'string' },
    kinds: { type: 'string' },
    limit: { type: 'string' },
    'timeout-ms': { type: 'string' },
    out: { type: 'string' },
  },
})

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

function isKind(value: string): value is DraftKindName {
  return DRAFT_KIND_NAMES.some((k) => k === value)
}

const profileId = values.profile ?? fail('--profile <llm profile id> is required')
const timeoutMs = Number(values['timeout-ms'] ?? 180_000)
const kinds = (values.kinds?.split(',') ?? [...DRAFT_KIND_NAMES]).map((k) =>
  isKind(k) ? k : fail(`unknown kind: ${k}`),
)
const limit = values.limit === undefined ? Number.POSITIVE_INFINITY : Number(values.limit)
const cases = kinds.flatMap((kind) => loadCases([kind]).slice(0, limit))

const hub = {
  profileId,
  timeoutMs,
  ...(values['llm-addon'] === undefined ? {} : { llmAddonId: values['llm-addon'] }),
  ...(values.server === undefined ? {} : { server: values.server }),
}
const site = loadSite()
const report = await runDraftEval(
  profileId,
  {
    site,
    nc: loadNcSite(site),
    generateFor: (kind) =>
      hubGenerate(kind === 'automation' ? AUTOMATION_CONSUMER : NC_RULE_CONSUMER, hub),
  },
  cases,
  (r) => console.log(`${r.kind}/${r.id}: ${r.semanticEqual ? 'ok' : (r.issues[0] ?? 'differs')}`),
)

const outDir = values.out ?? DEFAULT_OUT_DIR
await mkdir(outDir, { recursive: true })
const stem = path.join(outDir, profileId.replace(/[^A-Za-z0-9._-]+/g, '_'))
await writeFile(`${stem}.json`, `${JSON.stringify(report, null, 2)}\n`)
await writeFile(`${stem}.md`, renderMarkdown(report))
console.log(renderMarkdown(report))
