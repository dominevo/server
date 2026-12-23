/**
 * Reads the load verdicts the two probes saved next to the models (D910,
 * D926) and answers `pipeline-runner.getAcceleratorVerdicts`.
 *
 *  - OpenVINO: `<models>/.ov-cache/<model>.<DEVICE>.ovprobe.json`
 *  - Core ML:  `<models>/.coreml-cache/<model>.<device>.probe.json`
 *
 * Read-only: nothing is loaded and nothing is written. The probes decide what
 * a verdict means; this only mirrors their two rules so the answer says what
 * the pool would do: an unconfirmed `crashed` reads `suspect`, and a verdict
 * whose key no longer matches the model is history (`staleReason`).
 *
 * Bounded: at most `maxFiles` verdict files and `maxFileBytes` per file are
 * read, and the answer says when either bound was hit. A model file is
 * fingerprinted once however many verdict files name it.
 *
 * Nothing leaves the node that names a path, the models folder or an address:
 * model NAMES only, and the probe's own detail text is scrubbed (a failed
 * read reports the error code, not the path it failed on).
 */
import { hostname } from 'node:os'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  type AcceleratorVerdictEntry,
  type AcceleratorVerdictsResult,
  PROBE_CRASH_COOL_OFF_SEC,
  PROBE_CRASHES_TO_CONFIRM,
  type ProbeFormat,
  type ProbeVerdict,
  type VerdictStaleReason,
} from '@dominevo/types'
import { z } from 'zod'
import type { ModelIdOfStem } from './verdict-model-ids.js'

const MAX_DETAIL_CHARS = 300

/** The bounds of one read. A node holds a handful of models times a handful of devices. */
export interface VerdictLimits {
  readonly maxFiles: number
  readonly maxFileBytes: number
}

export const DEFAULT_VERDICT_LIMITS: VerdictLimits = { maxFiles: 400, maxFileBytes: 65_536 }

export interface VerdictReaderDeps {
  /** The catalog id of a verdict file's model (`verdict-model-ids.ts`). */
  readonly modelIdOf: ModelIdOfStem
  readonly limits?: VerdictLimits
  /** Called each time a model file's fingerprint is computed (a spec counts them). */
  readonly onFingerprint?: () => void
}

interface FormatSource {
  readonly format: ProbeFormat
  readonly folder: string
  readonly suffix: string
}

const SOURCES: readonly FormatSource[] = [
  { format: 'openvino', folder: '.ov-cache', suffix: '.ovprobe.json' },
  { format: 'coreml', folder: '.coreml-cache', suffix: '.probe.json' },
]

const CrashSchema = z.looseObject({ at: z.number().optional(), detail: z.string().optional() })

const StoredVerdictSchema = z.looseObject({
  verdict: z.enum(['ok', 'suspect', 'crashed']),
  detail: z.string().optional(),
  crashes: z.array(CrashSchema).optional(),
})

const OpenvinoFileSchema = StoredVerdictSchema.extend({
  key: z.looseObject({
    model: z.record(z.string(), z.tuple([z.number(), z.number()])),
    env: z.string().optional(),
  }),
})

const CoremlFingerprintSchema = z.looseObject({
  kind: z.string(),
  files: z.number(),
  size: z.number(),
  mtimeNs: z.number(),
})

const CoremlFileSchema = StoredVerdictSchema.extend({
  key: z.looseObject({
    fingerprint: CoremlFingerprintSchema,
    os: z.string().optional(),
  }),
})

interface Parsed {
  readonly verdict: ProbeVerdict
  readonly crashCount: number
  readonly lastCrashAtMs: number | null
  readonly detail: string
  readonly runtime: string | null
}

type Stored = z.infer<typeof StoredVerdictSchema>

/** The probes' own normalisation: an unconfirmed `crashed` reads `suspect`; a crash list is never empty. */
function normalise(
  stored: Stored,
  runtime: string | null,
  scrub: (text: string) => string,
): Parsed {
  const crashes = stored.verdict === 'ok' ? [] : (stored.crashes ?? [])
  const list = stored.verdict !== 'ok' && crashes.length === 0 ? [{ at: 0 }] : crashes
  const times = list.map((c) => c.at ?? 0)
  const first = times[0] ?? 0
  const last = times[times.length - 1] ?? 0
  const confirmed =
    list.length >= PROBE_CRASHES_TO_CONFIRM && last - first >= PROBE_CRASH_COOL_OFF_SEC
  const verdict: ProbeVerdict =
    stored.verdict === 'crashed' && !confirmed ? 'suspect' : stored.verdict
  return {
    verdict,
    crashCount: list.length,
    lastCrashAtMs: last > 0 ? Math.round(last * 1000) : null,
    detail: scrub(stored.detail ?? ''),
    runtime,
  }
}

function errorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string') {
    return err.code
  }
  return 'read-failed'
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** An IPv6 literal: a compressed form (`::`) or a full eight-group one. A clock time (`12:30:45`) is neither. */
const IPV6 = /(?<![\w:])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}(?:%\w+)?(?![\w:])/g
const WINDOWS_PATH = /[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*[^\\/:*?"<>|\s]*/g
const UNC_PATH = /\\\\[^\\\s]+(?:\\[^\\/:*?"<>|\r\n]+)*/g
const POSIX_PATH = /(?<![\w.:])(?:\/[^/\r\n'"]+(?=\/))*\/[^\s/'"():,;]+/g

function makeScrub(modelsDir: string): (text: string) => string {
  const names = [modelsDir, hostname()].filter((n) => n.length > 2)
  const redactions = names.map((n) => new RegExp(escapeRegExp(n), 'gi'))
  return (text) => {
    let out = text
    for (const re of redactions) out = out.replace(re, '<redacted>')
    out = out
      .replace(UNC_PATH, '<path>')
      .replace(WINDOWS_PATH, '<path>')
      .replace(POSIX_PATH, '<path>')
      .replace(IPV6, (m) => (m.includes('::') || m.split(':').length >= 6 ? '<address>' : m))
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<address>')
    return out.length > MAX_DETAIL_CHARS ? `${out.slice(0, MAX_DETAIL_CHARS)}...` : out
  }
}

/** `<model>.<device>` from a verdict file name; the device is the last dotted part. */
function splitName(fileName: string, suffix: string): { model: string; device: string } | null {
  const stem = fileName.slice(0, fileName.length - suffix.length)
  const dot = stem.lastIndexOf('.')
  if (dot <= 0 || dot === stem.length - 1) return null
  return { model: stem.slice(0, dot), device: stem.slice(dot + 1) }
}

async function statNs(path: string): Promise<{ size: number; mtimeNs: number } | null> {
  try {
    const st = await stat(path, { bigint: true })
    return { size: Number(st.size), mtimeNs: Number(st.mtimeNs) }
  } catch {
    return null
  }
}

/** Each model file is looked at once per read, however many verdict files name it. */
class OnDisk {
  private readonly files = new Map<string, Promise<{ size: number; mtimeNs: number } | null>>()
  private readonly packages = new Map<string, Promise<CoremlPrint | null>>()

  constructor(
    private readonly modelsDir: string,
    private readonly onFingerprint: () => void,
  ) {}

  file(name: string): Promise<{ size: number; mtimeNs: number } | null> {
    const key = basename(name)
    let found = this.files.get(key)
    if (found === undefined) {
      this.onFingerprint()
      found = statNs(join(this.modelsDir, key))
      this.files.set(key, found)
    }
    return found
  }

  coreml(model: string): Promise<CoremlPrint | null> {
    let found = this.packages.get(model)
    if (found === undefined) {
      this.onFingerprint()
      found = coremlOnDisk(this.modelsDir, model)
      this.packages.set(model, found)
    }
    return found
  }
}

async function openvinoStale(
  disk: OnDisk,
  recorded: { readonly [file: string]: readonly [number, number] },
): Promise<VerdictStaleReason | null> {
  const files = Object.entries(recorded)
  if (files.length === 0) return 'model-missing'
  for (const [name, [size, mtimeNs]] of files) {
    const now = await disk.file(name)
    if (now === null) return 'model-missing'
    if (now.size !== size || now.mtimeNs !== mtimeNs) return 'model-changed'
  }
  return null
}

interface CoremlPrint {
  readonly kind: string
  readonly files: number
  readonly size: number
  readonly mtimeNs: number
}

/** The Core ML package fingerprint, computed as the pool computes it (`_coreml_model_fingerprint`). */
async function coremlFingerprint(path: string): Promise<CoremlPrint | null> {
  const top = await stat(path, { bigint: true }).catch(() => null)
  if (top === null) return null
  if (!top.isDirectory()) {
    return { kind: 'file', files: 1, size: Number(top.size), mtimeNs: Number(top.mtimeNs) }
  }
  let size = 0
  let files = 0
  let latest = 0n
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      const st = await stat(full, { bigint: true })
      size += Number(st.size)
      files += 1
      if (full === join(path, 'Manifest.json')) continue
      if (st.mtimeNs > latest) latest = st.mtimeNs
    }
  }
  try {
    await walk(path)
  } catch {
    return null
  }
  return { kind: 'dir', files, size, mtimeNs: Number(latest) }
}

/** The fingerprint of the model as it is on disk now, whichever Core ML extension it has. */
async function coremlOnDisk(modelsDir: string, model: string): Promise<CoremlPrint | null> {
  for (const extension of ['.mlpackage', '.mlmodel']) {
    const now = await coremlFingerprint(join(modelsDir, `${model}${extension}`))
    if (now !== null) return now
  }
  return null
}

async function coremlStale(
  disk: OnDisk,
  model: string,
  recorded: z.infer<typeof CoremlFingerprintSchema>,
): Promise<VerdictStaleReason | null> {
  const now = await disk.coreml(model)
  if (now === null) return 'model-missing'
  const same =
    now.kind === recorded.kind &&
    now.files === recorded.files &&
    now.size === recorded.size &&
    now.mtimeNs === recorded.mtimeNs
  return same ? null : 'model-changed'
}

type Timed = AcceleratorVerdictEntry & { readonly writtenAtMs: number }
type Skipped = AcceleratorVerdictsResultRead['skipped'][number]
type AcceleratorVerdictsResultRead = Extract<AcceleratorVerdictsResult, { status: 'read' }>

interface Collected {
  readonly entries: readonly Timed[]
  readonly skipped: readonly Skipped[]
  readonly hadFiles: boolean
  /** Files left unread because the file bound was reached. */
  readonly leftUnread: number
}

async function collect(
  modelsDir: string,
  source: FormatSource,
  scrub: (text: string) => string,
  deps: VerdictReaderDeps,
  disk: OnDisk,
  budget: number,
): Promise<Collected | { readonly unreadable: string }> {
  const limits = deps.limits ?? DEFAULT_VERDICT_LIMITS
  const folder = join(modelsDir, source.folder)
  let names: string[]
  try {
    names = (await readdir(folder)).filter((n) => n.endsWith(source.suffix)).toSorted()
  } catch (err: unknown) {
    const code = errorCode(err)
    return code === 'ENOENT'
      ? { entries: [], skipped: [], hadFiles: false, leftUnread: 0 }
      : { unreadable: code }
  }
  const entries: Timed[] = []
  const skipped: Skipped[] = []
  for (const name of names.slice(0, Math.max(0, budget))) {
    const parts = splitName(name, source.suffix)
    if (parts === null) {
      skipped.push({
        file: name,
        reason: 'the file name does not carry a model and a device',
        deviceKey: null,
        model: null,
      })
      continue
    }
    const deviceKey = `${source.format}:${parts.device.toLowerCase()}`
    const whose = { deviceKey, model: parts.model }
    try {
      const path = join(folder, name)
      const st = await stat(path)
      if (st.size > limits.maxFileBytes) {
        skipped.push({
          file: name,
          reason: `the file is larger than ${limits.maxFileBytes} bytes and was not read`,
          ...whose,
        })
        continue
      }
      const json: unknown = JSON.parse(await readFile(path, 'utf8'))
      const base = {
        model: parts.model,
        modelId: deps.modelIdOf(source.format, parts.model),
        format: source.format,
        device: parts.device,
        deviceKey,
        writtenAtMs: st.mtimeMs,
      }
      if (source.format === 'openvino') {
        const file = OpenvinoFileSchema.parse(json)
        const parsed = normalise(file, file.key.env ?? null, scrub)
        const staleReason = await openvinoStale(disk, file.key.model)
        entries.push({ ...base, ...parsed, staleReason })
      } else {
        const file = CoremlFileSchema.parse(json)
        const parsed = normalise(file, file.key.os ?? null, scrub)
        const staleReason = await coremlStale(disk, parts.model, file.key.fingerprint)
        entries.push({ ...base, ...parsed, staleReason })
      }
    } catch (err: unknown) {
      skipped.push({
        file: name,
        reason:
          err instanceof z.ZodError
            ? 'the file is not a verdict the probes write'
            : errorReason(err),
        ...whose,
      })
    }
  }
  return {
    entries,
    skipped,
    hadFiles: names.length > 0,
    leftUnread: Math.max(0, names.length - Math.max(0, budget)),
  }
}

function errorReason(err: unknown): string {
  if (err instanceof SyntaxError) return 'the file is not valid JSON'
  return `the file could not be read (${errorCode(err)})`
}

/**
 * An OpenVINO env is `<version>|<GPU architecture>`; a failed property read
 * leaves one part out. Core ML names the macOS build. Only a complete runtime
 * can be compared: an incomplete one says nothing about a change.
 */
function runtimeIsComplete(format: ProbeFormat, runtime: string | null): runtime is string {
  if (runtime === null || runtime.trim() === '') return false
  if (format === 'coreml') return true
  const parts = runtime.split('|')
  return parts.length === 2 && parts.every((p) => p.trim() !== '')
}

/**
 * A verdict measured under a different runtime than the newest COMPLETE-runtime
 * verdict of its format is history: something newer ran, under another OpenVINO
 * / driver / macOS build. The runtime that runs NOW is not known to this
 * process, so that newest verdict stands in for it. A verdict whose own runtime
 * is incomplete is never marked (a failed property read, likely on a GPU that
 * crashes, must not turn a current crash into history): the answer says the
 * runtime could not be compared instead.
 */
function markRuntimeChanged(entries: readonly Timed[]): {
  readonly entries: AcceleratorVerdictEntry[]
  readonly notes: string[]
} {
  const newest = new Map<ProbeFormat, { runtime: string; at: number }>()
  const incomplete = new Map<ProbeFormat, number>()
  for (const e of entries) {
    if (!runtimeIsComplete(e.format, e.runtime)) {
      incomplete.set(e.format, (incomplete.get(e.format) ?? 0) + 1)
      continue
    }
    const seen = newest.get(e.format)
    if (seen === undefined || e.writtenAtMs > seen.at) {
      newest.set(e.format, { runtime: e.runtime, at: e.writtenAtMs })
    }
  }
  const marked = entries.map(({ writtenAtMs: _written, ...entry }) => {
    const current = newest.get(entry.format)?.runtime ?? null
    const changed =
      runtimeIsComplete(entry.format, entry.runtime) &&
      current !== null &&
      entry.runtime !== current
    return entry.staleReason === null && changed
      ? { ...entry, staleReason: 'runtime-changed' as const }
      : entry
  })
  const notes = [...incomplete].map(
    ([format, count]) =>
      `The runtime could not be compared for ${count} ${format} verdict${count === 1 ? '' : 's'}: the record names no complete runtime (version and device architecture), so those are kept as they are.`,
  )
  return { entries: marked, notes }
}

/** The saved verdicts of this node, from its models folder. */
export async function readAcceleratorVerdicts(
  modelsDir: string,
  deps: VerdictReaderDeps,
): Promise<AcceleratorVerdictsResult> {
  const limits = deps.limits ?? DEFAULT_VERDICT_LIMITS
  const scrub = makeScrub(modelsDir)
  const disk = new OnDisk(modelsDir, deps.onFingerprint ?? (() => undefined))
  const all: Timed[] = []
  const skipped: Skipped[] = []
  let anyFiles = false
  let unread = 0
  let budget = limits.maxFiles
  for (const source of SOURCES) {
    const found = await collect(modelsDir, source, scrub, deps, disk, budget)
    if ('unreadable' in found) {
      return {
        status: 'unreadable',
        reason: `the ${source.format} verdict folder could not be read (${found.unreadable})`,
      }
    }
    all.push(...found.entries)
    skipped.push(...found.skipped)
    anyFiles ||= found.hadFiles
    unread += found.leftUnread
    budget -= found.entries.length + found.skipped.length
  }
  if (!anyFiles) return { status: 'none-recorded' }
  const compared = markRuntimeChanged(all)
  const notes =
    unread > 0
      ? [
          `${unread} more verdict file${unread === 1 ? ' was' : 's were'} not read (the limit is ${limits.maxFiles} files).`,
          ...compared.notes,
        ]
      : compared.notes
  return { status: 'read', entries: compared.entries, skipped, notes }
}
