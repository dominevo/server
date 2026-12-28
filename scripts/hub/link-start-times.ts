#!/usr/bin/env tsx
/**
 * How long the links between two devices take to work after they are switched on, and after a start
 * of the hub (planning#1686).
 *
 *   npx tsx scripts/hub/link-start-times.ts --server <host> --source <deviceId> --target <deviceId>
 *   (optional) --links <n>   how many test links (20)
 *              --restart     also measure a start of the hub: it PRINTS the command and waits
 *              --wait <s>    how long to wait for that start (300)
 *   … --server <host> --clean                 list what earlier runs left behind, remove nothing
 *   … --server <host> --clean --run <id>      remove what that run left (or --all-runs: every run)
 *
 * For a DEV hub. `--server` is REQUIRED and is the only hub it talks to: no environment variable, no
 * saved address. It never restarts a hub: somebody runs the printed command.
 *
 * It creates the links switched off, switches them on together, reads the times from the hub's log and
 * removes the links, also after a failure or Ctrl-C. A link listens to an event no device sends, so
 * none of them ever commands the target.
 */
import * as path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import {
  builtinAutomationTemplate,
  type CoreBlockInput,
  errMsg,
  generateAutomationBlock,
  instantiateAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerValues,
} from '@dominevo/types'
import { z } from 'zod'
import { inLanes } from '../../packages/system/src/builtins/core-blocks/block-launch-queue.js'
import { type HubCall, hubMjsCall } from './hub-call.js'

export const TEST_LINK_PREFIX = 'links-start-test '
/** An event no device sends: the test links are started, never fired. */
const NEVER_SENT = 'links-start-test-never-sent'
/** How many calls the script has under way at a time. */
const CALLS_AT_A_TIME = 4
const POLL_MS = 1_000
const LINKS_UP_MS = 120_000
const CLEAN_TRIES = 30
const LOG_PAGES_MAX = 20

const SPAWNED = 'core block runner spawned'
const SERVING = 'core block started'
const READY = 'core-blocks ready'
const QUEUE_EMPTY = 'core blocks start queue is empty'

const USAGE =
  'usage: link-start-times.ts --server <host> --source <deviceId> --target <deviceId> [--links n] [--restart] [--wait s]\n' +
  '       link-start-times.ts --server <host> --clean [--run <id> | --all-runs]'

const DeviceIdSchema = z.coerce.number().int().positive()
/** Also what a run id is in the name of a link: see {@link OWN_NAME}. */
const RunIdSchema = z.string().regex(/^[a-z0-9]+$/)
export const ALL_RUNS = '*'
const ArgsSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('clean'),
    server: z.string().min(1),
    /** Whose links go. `null`: nobody's, they are only listed. */
    runs: z.union([RunIdSchema, z.literal(ALL_RUNS), z.null()]),
  }),
  z.object({
    mode: z.literal('measure'),
    server: z.string().min(1),
    source: DeviceIdSchema,
    target: DeviceIdSchema,
    links: z.coerce.number().int().min(1).max(100),
    restart: z.boolean(),
    waitMs: z.coerce
      .number()
      .int()
      .positive()
      .transform((s) => s * 1_000),
  }),
])
export type Args = z.infer<typeof ArgsSchema>
type MeasureArgs = Extract<Args, { mode: 'measure' }>

const VALUE_FLAGS = ['--server', '--source', '--target', '--links', '--wait', '--run'] as const
const SWITCHES = ['--restart', '--clean', '--all-runs'] as const

/** Refuses anything it does not know, and a hub that is not named exactly once. */
export function readArgs(argv: readonly string[]): Args {
  const values = new Map<string, string>()
  const switches = new Set<string>()
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i] ?? ''
    if (SWITCHES.some((s) => s === flag)) {
      switches.add(flag)
      continue
    }
    if (!VALUE_FLAGS.some((f) => f === flag))
      throw new Error(`unknown argument "${flag}"\n${USAGE}`)
    const value = argv[(i += 1)]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
    if (values.has(flag)) throw new Error(`${flag} is given twice`)
    values.set(flag, value)
  }
  if (!values.has('--server')) {
    throw new Error(`--server is required: this script never picks a hub\n${USAGE}`)
  }
  const picksRuns = values.has('--run') || switches.has('--all-runs')
  if (picksRuns && !switches.has('--clean')) throw new Error(`only --clean takes a run\n${USAGE}`)
  if (values.has('--run') && switches.has('--all-runs')) {
    throw new Error('--run and --all-runs exclude each other')
  }
  const named = values.get('--run')
  if (named !== undefined && !RunIdSchema.safeParse(named).success) {
    throw new Error(`"${named}" is not a run id\n${USAGE}`)
  }
  const parsed = ArgsSchema.safeParse({
    mode: switches.has('--clean') ? 'clean' : 'measure',
    server: values.get('--server'),
    source: values.get('--source'),
    target: values.get('--target'),
    links: values.get('--links') ?? 20,
    restart: switches.has('--restart'),
    waitMs: values.get('--wait') ?? 300,
    runs: switches.has('--all-runs') ? ALL_RUNS : (values.get('--run') ?? null),
  })
  if (!parsed.success) throw new Error(USAGE)
  return parsed.data
}

/** One test link, made the way Customize makes a link, switched off. */
export function testLink(name: string, source: number, target: number): CoreBlockInput {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('the link template is not shipped here')
  const made = instantiateAutomationTemplate(
    LINKED_TRIGGER_TEMPLATE_ID,
    payload,
    linkedTriggerValues({
      targetDeviceId: target,
      action: 'on',
      sources: [{ kind: 'device-fired', deviceId: source, eventIds: [NEVER_SENT] }],
    }),
  )
  if (!made.ok) throw new Error('the link template does not take these devices')
  return { name, code: generateAutomationBlock({ name, recipe: made.recipe }), enabled: false }
}

const BlockSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  code: z.string(),
  updatedAt: z.number(),
})
const OneBlockSchema = z.looseObject({ block: BlockSchema })
const BlocksSchema = z.looseObject({ blocks: z.array(BlockSchema) })
type Block = z.infer<typeof BlockSchema>

const LineSchema = z.looseObject({
  timestamp: z.string().transform((at) => Date.parse(at)),
  message: z.string(),
  meta: z.record(z.string(), z.unknown()).optional(),
})
export type Line = z.output<typeof LineSchema>
const PageSchema = z.looseObject({
  entries: z.array(LineSchema),
  nextBefore: z.string().nullable(),
  done: z.boolean(),
})

/** The lines that say exactly `message`, from `since` (the hub's clock) on, oldest first. */
async function linesOf(hub: HubCall, message: string, since: number): Promise<readonly Line[]> {
  const found: Line[] = []
  let before: string | null = null
  for (let page = 0; page < LOG_PAGES_MAX; page += 1) {
    const answer = PageSchema.parse(
      await hub.query('logs.query', {
        text: message,
        since,
        limit: 1_000,
        ...(before === null ? {} : { before }),
      }),
    )
    found.push(...answer.entries.filter((l) => l.message === message && l.timestamp >= since))
    if (answer.done || answer.nextBefore === null) {
      return found.toSorted((a, b) => a.timestamp - b.timestamp)
    }
    before = answer.nextBefore
  }
  throw new Error(`the log of the hub is too long to read back to the start ("${message}")`)
}

export interface Figures {
  readonly links: number
  /** From the start of the count to a link that listens: the first, the middle and the last one. */
  readonly firstMs: number
  readonly p50Ms: number
  readonly lastMs: number
  /** Links whose process was started more than once. */
  readonly startedTwice: number
  /** The middle value of each part of a launch. `null`: no link had that part. */
  readonly compileMs: number | null
  readonly writeMs: number | null
  readonly spawnMs: number | null
  /** From the start of a link's own process to a link that listens. */
  readonly processMs: number | null
}

const middle = (values: readonly number[]): number | null =>
  values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? null

/** The figures, or `null` while a link does not listen yet. */
export function figuresOf(
  ids: readonly string[],
  spawned: readonly Line[],
  serving: readonly Line[],
  from: number,
): Figures | null {
  const mine = (line: Line): boolean => ids.some((id) => id === line.meta?.['blockId'])
  const numbers = (lines: readonly Line[], key: string): readonly number[] =>
    lines.flatMap((l) => {
      const value = l.meta?.[key]
      return typeof value === 'number' ? [value] : []
    })
  const launches = spawned.filter(mine)
  const listening = serving.filter(mine)
  const firsts = ids.flatMap((id) => {
    const line = listening.find((l) => l.meta?.['blockId'] === id)
    return line === undefined ? [] : [line.timestamp - from]
  })
  const p50Ms = middle(firsts)
  if (firsts.length < ids.length || p50Ms === null) return null
  return {
    links: ids.length,
    firstMs: Math.min(...firsts),
    p50Ms,
    lastMs: Math.max(...firsts),
    startedTwice: ids.filter((id) => launches.filter((l) => l.meta?.['blockId'] === id).length > 1)
      .length,
    compileMs: middle(numbers(launches, 'compileMs')),
    writeMs: middle(numbers(launches, 'writeMs')),
    spawnMs: middle(numbers(launches, 'spawnMs')),
    processMs: middle(numbers(listening, 'servingMs')),
  }
}

export interface Ports {
  readonly hub: HubCall
  /** Waits; rejects when the script is asked to end. */
  readonly pause: (ms: number, signal?: AbortSignal) => Promise<unknown>
  readonly now: () => number
  readonly say: (text: string) => void
  /** Set when the script is asked to end: it stops there and removes what it created. */
  readonly signal: AbortSignal
  /** Tells this run's links from those of another. */
  readonly runId: string
}

/** Asks until there is an answer. A hub that does not answer counts as "not yet" when `mayBeDown`. */
async function until<T>(
  { pause: wait, now, signal }: Ports,
  what: string,
  maxMs: number,
  mayBeDown: boolean,
  ask: () => Promise<T | null>,
): Promise<T> {
  const end = now() + maxMs
  let last = ''
  while (now() < end) {
    signal.throwIfAborted()
    try {
      const answer = await ask()
      if (answer !== null) return answer
    } catch (error: unknown) {
      if (!mayBeDown) throw error
      last = `: ${errMsg(error)}`
    }
    await wait(POLL_MS, signal)
  }
  throw new Error(`${what} did not come within ${Math.round(maxMs / 1_000)} s${last}`)
}

/** The name of a test link: the prefix, the run, the number. */
const OWN_NAME = new RegExp(`^${TEST_LINK_PREFIX}([a-z0-9]+) \\d{3}$`)

/** The run a block belongs to, or `null` when this script did not make it: name AND content say so. */
function runOf(block: Block): string | null {
  return block.code.includes(NEVER_SENT) ? (OWN_NAME.exec(block.name)?.[1] ?? null) : null
}

async function testLinksOn(hub: HubCall, runs: string): Promise<readonly Block[]> {
  const { blocks } = BlocksSchema.parse(await hub.query('coreBlocks.list', undefined))
  return blocks.filter((block) => {
    const madeBy = runOf(block)
    return madeBy !== null && (runs === ALL_RUNS || madeBy === runs)
  })
}

/**
 * `work` over every item, some at a time. The first failure, or a signal, starts no further item;
 * what is under way is waited for, so nothing is still being written when this one rejects.
 */
async function allOrStop<T>(
  items: readonly T[],
  signal: AbortSignal | null,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const failures: unknown[] = []
  await inLanes(items, CALLS_AT_A_TIME, async (item) => {
    if (failures.length > 0 || signal?.aborted === true) return
    try {
      await work(item)
    } catch (error: unknown) {
      failures.push(error)
    }
  })
  if (failures.length > 0) throw failures[0]
  signal?.throwIfAborted()
}

/** Removes the links of that run (or {@link ALL_RUNS}), and asks again until the hub lists none. */
export async function removeTestLinks(
  { hub, pause: wait, say }: Pick<Ports, 'hub' | 'pause' | 'say'>,
  runs: string,
): Promise<void> {
  let problem = ''
  let seen = 0
  for (let attempt = 0; attempt < CLEAN_TRIES; attempt += 1) {
    if (attempt > 0) await wait(POLL_MS)
    try {
      const left = await testLinksOn(hub, runs)
      // Twice: a creation that was cut short on this side can still land on the hub.
      if (left.length === 0 && attempt > 0) {
        say(`removed ${seen} test links`)
        return
      }
      await allOrStop(left, null, async ({ id }) => {
        await hub.mutate('coreBlocks.delete', { blockId: id })
        seen += 1
      })
    } catch (error: unknown) {
      problem = errMsg(error)
    }
  }
  const pick = runs === ALL_RUNS ? '--all-runs' : `--run ${runs}`
  throw new Error(
    `test links may be left on the hub: run it again with --clean ${pick}${problem === '' ? '' : ` (${problem})`}`,
  )
}

/** Lists the test links, and removes those of the runs that were named. */
export async function clean(
  ports: Pick<Ports, 'hub' | 'pause' | 'say'>,
  runs: string | null,
): Promise<void> {
  const links = await testLinksOn(ports.hub, runs ?? ALL_RUNS)
  for (const link of links) ports.say(`${link.id}  ${link.name}`)
  if (links.length === 0) return ports.say('no such test links on this hub')
  if (runs === null) {
    return ports.say('nothing removed: name the run with --run <id>, or give --all-runs')
  }
  await removeTestLinks(ports, runs)
}

/** `scripts/hub/hub.mjs` as somebody would type it. */
export function restartCommand(server: string): string {
  return `node scripts/hub/hub.mjs --server ${server} POST serverManagement.restartServer`
}

export interface Report {
  readonly switchedOn: Figures
  readonly restarted: {
    /** From `core-blocks ready` of the new process: a link may listen before that line. */
    readonly links: Figures
    readonly queue: Readonly<Record<string, unknown>> | null
  } | null
}

async function measure(args: MeasureArgs, ports: Ports): Promise<Report> {
  const { hub, say, signal } = ports
  const names = Array.from(
    { length: args.links },
    (_, i) => `${TEST_LINK_PREFIX}${ports.runId} ${String(i + 1).padStart(3, '0')}`,
  )
  const created: Block[] = []
  await allOrStop(names, signal, async (name) => {
    const block = testLink(name, args.source, args.target)
    created.push(OneBlockSchema.parse(await hub.mutate('coreBlocks.create', { block })).block)
  })
  const ids = created.map((b) => b.id)
  say(`run ${ports.runId}: created ${ids.length} test links on ${args.server}, switched off`)

  const on: number[] = []
  await allOrStop(ids, signal, async (blockId) => {
    const { block } = OneBlockSchema.parse(
      await hub.mutate('coreBlocks.setEnabled', { blockId, enabled: true }),
    )
    on.push(block.updatedAt)
  })
  // The hub's own stamp of the first switch: its log is on the same clock.
  const from = Math.min(...on)
  const read = async (since: number, zero: number): Promise<Figures | null> =>
    figuresOf(ids, await linesOf(hub, SPAWNED, since), await linesOf(hub, SERVING, since), zero)
  const switchedOn = await until(ports, 'every test link listening', LINKS_UP_MS, false, () =>
    read(from, from),
  )
  if (!args.restart) return { switchedOn, restarted: null }

  const before = from + switchedOn.lastMs + 1
  say(`now restart the hub, this script does not do it:\n  ${restartCommand(args.server)}`)
  const ready = await until(ports, 'the start of the hub', args.waitMs, true, async () => {
    const lines = await linesOf(hub, READY, before)
    return lines.at(-1)?.timestamp ?? null
  })
  const links = await until(ports, 'every test link listening again', args.waitMs, true, () =>
    read(before, ready),
  )
  // The other blocks follow the links, one after another: that queue may still be running.
  const queue = await until(ports, 'the end of the start queue', args.waitMs, true, async () => {
    const lines = await linesOf(hub, QUEUE_EMPTY, before)
    return lines.at(-1) ?? null
  }).catch(() => null)
  signal.throwIfAborted()
  return { switchedOn, restarted: { links, queue: queue?.meta ?? null } }
}

/** Measures, and removes this run's links however that ended. */
export async function run(args: MeasureArgs, ports: Ports): Promise<Report> {
  const left = await testLinksOn(ports.hub, ALL_RUNS)
  if (left.length > 0) {
    throw new Error(
      `${left.length} test links of an earlier run are on this hub: --clean lists them`,
    )
  }
  let failure: unknown = null
  try {
    return await measure(args, ports)
  } catch (error: unknown) {
    failure = error
    throw error
  } finally {
    await removeTestLinks(ports, ports.runId).catch((error: unknown) => {
      if (failure === null) throw error
      // The first failure is the one to report; this one is said beside it.
      ports.say(errMsg(error))
    })
  }
}

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2))
  const ending = new AbortController()
  // `once`: a second signal ends the script at once.
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    process.once(name, () => ending.abort(new Error('stopped, removing the test links')))
  }
  const ports: Ports = {
    hub: hubMjsCall(args.server),
    pause: (ms, signal) => pause(ms, undefined, { signal }),
    now: () => Date.now(),
    say: (text) => process.stderr.write(`${text}\n`),
    signal: ending.signal,
    runId: Date.now().toString(36),
  }
  if (args.mode === 'clean') return clean(ports, args.runs)
  process.stdout.write(`${JSON.stringify(await run(args, ports), null, 2)}\n`)
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')
) {
  main().catch((error: unknown) => {
    process.stderr.write(`${errMsg(error)}\n`)
    process.exit(1)
  })
}
