#!/usr/bin/env tsx
/**
 * The live protocol over a data channel, measured (planning#1368, D1310). OPT-IN, about a minute and
 * a half, never part of a test run:
 *
 *   npx tsx scripts/bench-media-channel.mts --local
 *   npx tsx scripts/bench-media-channel.mts --hub http://<hub at home>:<port> --token-file <file> \
 *     --camera 8=<id> --camera 16=<id> [--node hub] [--seconds 15]
 *
 * For 1 and 4 viewers of each camera it prints the processor of the process that serves them, as a
 * part of one core and per viewer, the throughput, and the opening: cold (from nothing to the hub's
 * `welcome`, with the ticket) and warm (`open` to `opened`, and to the first picture, on a connection
 * that is there). `--local` runs the plane in a process of its own with cameras that are only sizes.
 *
 * On a hub the rate is what the camera gives: `8=` and `16=` are names, the measured rate is printed.
 * Its processor is what the hub's own process snapshot says of the stream broker, everything it does
 * included: take off the `before` line. Without thread counters it is `n/a`, to be read on the host. The token is
 * a person's, may watch both cameras, and the file must be readable by its owner only.
 */
import { type ChildProcess, fork } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { MEDIA_SOCKET_ROUTE } from '@dominevo/types/media-protocol'
import { z } from 'zod'
import { type Offer, Viewer } from './bench-media-channel/viewer.mjs'

const VIEWERS = [1, 4] as const
const WARM_OPENINGS = 5
const SAMPLE_MS = 3_000

/** Percent of one core over the time since the last call. `null`: not known. */
type Processor = () => Promise<number | null>

interface Hub {
  readonly offer: Offer
  readonly cameras: ReadonlyMap<string, number>
  /** Reads the processor while `work` runs. */
  measure(work: Promise<void>): Promise<number | null>
  stop(): void
}

const say = (line: string): void => void process.stdout.write(`${line}\n`)
const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN

const Ready = z.object({ port: z.number() })
const Cpu = z.object({ cpuUs: z.object({ user: z.number(), system: z.number() }) })
const LocalAnswer = z.object({ ok: z.literal(true), answer: z.string() })

const messageOf = (child: ChildProcess): Promise<unknown> =>
  new Promise((done, failed) => {
    child.once('message', done)
    child.once('exit', () => failed(new Error('the local hub ended')))
  })

async function localHub(): Promise<Hub> {
  const child = fork(fileURLToPath(new URL('./bench-media-channel/local-hub.mts', import.meta.url)))
  const { port } = Ready.parse(await messageOf(child))
  const usedUs = async (): Promise<number> => {
    const answer = messageOf(child)
    child.send('cpu')
    const { cpuUs } = Cpu.parse(await answer)
    return cpuUs.user + cpuUs.system
  }
  return {
    cameras: new Map([
      ['8', 8],
      ['16', 16],
    ]),
    offer: async (offer) => {
      const res = await fetch(`http://127.0.0.1:${String(port)}/`, { method: 'POST', body: offer })
      return LocalAnswer.parse(await res.json()).answer
    },
    measure: async (work) => {
      const [began, before] = [performance.now(), await usedUs()]
      await work
      return ((await usedUs()) - before) / 10 / (performance.now() - began)
    },
    stop: () => void child.kill(),
  }
}

const Envelope = z.object({
  result: z.object({ data: z.object({ json: z.unknown() }) }).optional(),
  error: z.object({ json: z.object({ message: z.string() }) }).optional(),
})
const Ticket = z.object({ ticket: z.string() })
const Answer = z.object({ answer: z.string() })
const Processes = z.array(
  z.object({
    addonId: z.string().nullable(),
    cpuMainPercent: z.number().nullable(),
    cpuGcPercent: z.number().nullable(),
  }),
)

function realHub(
  base: string,
  token: string,
  nodeId: string,
  cameras: ReadonlyMap<string, number>,
): Hub {
  const call = async (method: 'GET' | 'POST', path: string, input: unknown): Promise<unknown> => {
    const json = JSON.stringify({ json: input })
    const query = method === 'GET' ? `?input=${encodeURIComponent(json)}` : ''
    const res = await fetch(new URL(`/trpc/${path}${query}`, base), {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(method === 'POST' ? { body: json } : {}),
    })
    const { result, error } = Envelope.parse(await res.json())
    if (result === undefined) throw new Error(`${path}: ${error?.json.message ?? res.statusText}`)
    return result.data.json
  }
  const processor: Processor = async () => {
    const list = Processes.parse(await call('GET', 'metricsProvider.listNodeProcesses', { nodeId }))
    const broker = list.find(({ addonId }) => addonId?.includes(MEDIA_SOCKET_ROUTE.addonId))
    if (broker === undefined || broker.cpuMainPercent === null) return null
    return broker.cpuMainPercent + (broker.cpuGcPercent ?? 0)
  }
  /** The snapshot is a rate over its own window: the middle one of several is taken. */
  const sampled = async (going: () => boolean): Promise<number | null> => {
    const seen: number[] = []
    while (going()) {
      await sleep(SAMPLE_MS)
      const percent = await processor()
      if (percent !== null) seen.push(percent)
    }
    return seen.length === 0 ? null : median(seen)
  }
  return {
    cameras,
    offer: async (offer) => {
      const { ticket } = Ticket.parse(
        await call('POST', 'auth.mintSocketTicket', MEDIA_SOCKET_ROUTE),
      )
      const input = { ...MEDIA_SOCKET_ROUTE, ticket, offer }
      return Answer.parse(await call('POST', 'auth.openMediaChannel', input)).answer
    },
    measure: async (work) => {
      let going = true
      const over = work.finally(() => {
        going = false
      })
      const [percent] = await Promise.all([sampled(() => going), over])
      return percent
    },
    stop: () => {},
  }
}

async function runCell(hub: Hub, name: string, viewers: number, seconds: number): Promise<void> {
  const camera = hub.cameras.get(name)
  if (camera === undefined) return
  const open: Viewer[] = []
  try {
    const cold: number[] = []
    const pictures: number[] = []
    for (let index = 0; index < viewers; index += 1) {
      const viewer = new Viewer()
      open.push(viewer)
      cold.push(await viewer.connect(hub.offer))
      pictures.push((await viewer.open(camera)).pictureMs)
    }
    const before = open.map(({ bytes }) => bytes)
    const began = performance.now()
    const percent = await hub.measure(sleep(seconds * 1000))
    const elapsed = (performance.now() - began) / 1000
    const rates = open.map(
      ({ bytes }, index) => ((bytes - (before[index] ?? 0)) * 8) / 1e6 / elapsed,
    )
    const total = rates.reduce((sum, rate) => sum + rate, 0)
    const cpu =
      percent === null
        ? 'n/a'
        : `${(percent / 100).toFixed(2)} core, ${(percent / 100 / viewers).toFixed(3)} per viewer`
    say(
      `${name} Mbit/s x ${String(viewers)}: hub ${cpu}; ${total.toFixed(1)} Mbit/s in total, ` +
        `slowest viewer ${Math.min(...rates).toFixed(1)}; connected in ${median(cold).toFixed(0)} ms, ` +
        `then a picture in ${median(pictures).toFixed(0)} ms`,
    )
  } finally {
    await Promise.all(open.map((viewer) => viewer.leave()))
  }
}

async function runOpenings(hub: Hub): Promise<void> {
  const camera = [...hub.cameras.values()][0]
  if (camera === undefined) return
  const viewer = new Viewer()
  try {
    const cold = await viewer.connect(hub.offer)
    // The first one also learns what the camera sends.
    const first = await viewer.open(camera)
    const warm = []
    for (let index = 0; index < WARM_OPENINGS; index += 1) {
      viewer.closeStream()
      await sleep(300)
      warm.push(await viewer.open(camera))
    }
    const opened = warm.map(({ openedMs }) => openedMs)
    say(
      `cold: connected in ${cold.toFixed(0)} ms, a picture ${first.pictureMs.toFixed(0)} ms later; ` +
        `warm: opened in ${median(opened).toFixed(1)} ms (worst ${Math.max(...opened).toFixed(1)}), ` +
        `a picture in ${median(warm.map(({ pictureMs }) => pictureMs)).toFixed(0)} ms`,
    )
  } finally {
    await viewer.leave()
  }
}

function tokenIn(path: string): string {
  if ((statSync(path).mode & 0o077) !== 0)
    throw new Error(`${path} is readable by others: chmod 600`)
  return readFileSync(path, 'utf8').trim()
}

function camerasIn(pairs: readonly string[]): ReadonlyMap<string, number> {
  return new Map(
    pairs.map((pair) => {
      const [name = '', id = ''] = pair.split('=')
      if (!/^\d+$/.test(id)) throw new Error(`--camera ${pair}: want <rate>=<device id>`)
      return [name, Number(id)]
    }),
  )
}

const { values } = parseArgs({
  options: {
    local: { type: 'boolean', default: false },
    hub: { type: 'string' },
    'token-file': { type: 'string' },
    camera: { type: 'string', multiple: true, default: [] },
    node: { type: 'string', default: 'hub' },
    seconds: { type: 'string', default: '15' },
  },
})

async function hubOf(): Promise<Hub> {
  if (values.local) return localHub()
  const { hub, 'token-file': tokenFile, camera } = values
  if (hub === undefined || tokenFile === undefined || camera.length === 0) {
    throw new Error('want --local, or --hub, --token-file and --camera')
  }
  return realHub(hub, tokenIn(tokenFile), values.node, camerasIn(camera))
}

const hub = await hubOf()
try {
  await runOpenings(hub)
  if (!values.local) {
    const idle = await hub.measure(sleep(SAMPLE_MS * 3))
    say(`before: hub ${idle === null ? 'n/a' : `${(idle / 100).toFixed(2)} core`}`)
  }
  for (const name of hub.cameras.keys()) {
    for (const viewers of VIEWERS) await runCell(hub, name, viewers, Number(values.seconds))
  }
} finally {
  hub.stop()
}
process.exit(0)
