/**
 * Function benchmark runner of the Chat app (planning#1665). It asks a model questions, in Italian
 * and English, about a made-up home and for changes to it, and scores the function it chose, the
 * arguments, how often it answered about the home without any function, and whether it asked for one
 * that does not exist.
 *
 * Point it at the address and the model id of a profile the hub has (System, AI). The text goes from
 * this machine to that address; a model online costs what its service charges for the tokens.
 *
 *   npx tsx scripts/eval/assistant-tools/run.mts --url http://localhost:11434/v1 --model qwen3:8b
 *
 * Options: --kind openai-compatible|openai|anthropic|google   --api-key-file <file>
 *          --lang it|en   --limit N   --repeat N (each question so many times)   --out <dir>
 * Writes <out>/<model>.json and .md (default: test-output/assistant-tools).
 * That file is all it does: the hub never reads it, and offers the functions to every model that
 * takes them whatever the score. It is there to choose a model by.
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { createLlmClient } from '../../../packages/addon-ai/src/client/llm-client.ts'
import { LlmProfileSchema } from '../../../packages/types/src/capabilities/llm.cap.ts'
import { DEFAULT_OUT_DIR, loadCases, renderMarkdown, runEval, writeReport } from './lib.mts'

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    model: { type: 'string' },
    kind: { type: 'string', default: 'openai-compatible' },
    'api-key-file': { type: 'string' },
    lang: { type: 'string' },
    limit: { type: 'string' },
    repeat: { type: 'string' },
    out: { type: 'string' },
  },
})

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

const { url, model, kind, lang } = values
if (model === undefined) fail('--model <id> is required')
if (url === undefined && kind === 'openai-compatible')
  fail('--url <http://host:port/v1> is required')
if (lang !== undefined && lang !== 'it' && lang !== 'en') fail('--lang is it or en')
const limit = values.limit === undefined ? Infinity : Number(values.limit)
if (Number.isNaN(limit) || limit < 1) fail('--limit is a number of questions')

const repeat = Number(values.repeat ?? 1)
if (!Number.isInteger(repeat) || repeat < 1) fail('--repeat is how often each question is asked')

const keyFile = values['api-key-file']
const profile = LlmProfileSchema.safeParse({
  id: 'benchmark',
  name: 'benchmark',
  kind,
  addonId: 'ai',
  enabled: true,
  model,
  abilities: [{ ability: 'chat', origin: 'table', on: true, test: null }],
  providerConfig: {
    ...(url !== undefined ? { baseUrl: url } : {}),
    ...(keyFile !== undefined ? { apiKey: readFileSync(keyFile, 'utf8').trim() } : {}),
  },
})
if (!profile.success)
  fail(`not a profile: ${profile.error.issues.map((i) => i.path.join('.')).join(', ')}`)

const client = createLlmClient()
const report = await runEval(
  {
    profile: profile.data,
    people: {
      // As the hub sends a person's text: one attempt, no redirect.
      stream: (request, opts) =>
        client.openStream(
          {
            ...request,
            retry: { enabled: false, maxAttempts: 1 },
            noRedirect: true,
            signal: opts.signal,
          },
          opts,
        ),
    },
  },
  loadCases()
    .filter((one) => lang === undefined || one.lang === lang)
    .slice(0, limit),
  (r) => {
    const mark = r.unread
      ? 'UNREAD'
      : r.rightArguments
        ? 'ok   '
        : r.rightFunction
          ? 'args '
          : 'WRONG'
    console.error(`${mark} ${r.id} ${r.status} ${r.latencyMs}ms`)
  },
  repeat,
)
process.stdout.write(renderMarkdown(report))
for (const file of await writeReport(report, values.out ?? DEFAULT_OUT_DIR))
  console.error(`wrote ${file}`)
if (report.answered === 0) {
  console.error('The model gave no answer at all: check the address, the key and the model id.')
  process.exitCode = 1
}
