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

const MAX_DETAIL_CHARS = 300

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

function makeScrub(modelsDir: string): (text: string) => string {
  const names = [modelsDir, hostname()].filter((n) => n.length > 2)
  return (text) => {
    let out = text
    for (const name of names) out = out.split(name).join('<redacted>')
    out = out
      .replace(/(?<![\w.])(?:[A-Za-z]:)?(?:[\\/][^\s'"():,;\\/]+){2,}/g, '<path>')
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

async function openvinoStale(
  modelsDir: string,
  recorded: { readonly [file: string]: readonly [number, number] },
): Promise<VerdictStaleReason | null> {
  const files = Object.entries(recorded)
  if (files.length === 0) return 'model-missing'
  for (const [name, [size, mtimeNs]] of files) {
    const now = await statNs(join(modelsDir, basename(name)))
    if (now === null) return 'model-missing'
    if (now.size !== size || now.mtimeNs !== mtimeNs) return 'model-changed'
  }
  return null
}

/** The Core ML package fingerprint, computed as the pool computes it (`_coreml_model_fingerprint`). */
async function coremlFingerprint(
  path: string,
): Promise<{ kind: string; files: number; size: number; mtimeNs: number } | null> {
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

async function coremlStale(
  modelsDir: string,
  model: string,
  recorded: z.infer<typeof CoremlFingerprintSchema>,
): Promise<VerdictStaleReason | null> {
  for (const extension of ['.mlpackage', '.mlmodel']) {
    const now = await coremlFingerprint(join(modelsDir, `${model}${extension}`))
    if (now === null) continue
    const same =
      now.kind === recorded.kind &&
      now.files === recorded.files &&
      now.size === recorded.size &&
      now.mtimeNs === recorded.mtimeNs
    return same ? null : 'model-changed'
  }
  return 'model-missing'
}

interface Collected {
  readonly entries: readonly (AcceleratorVerdictEntry & { readonly writtenAtMs: number })[]
  readonly skipped: readonly { readonly file: string; readonly reason: string }[]
  readonly hadFiles: boolean
}

async function collect(
  modelsDir: string,
  source: FormatSource,
  scrub: (text: string) => string,
): Promise<Collected | { readonly unreadable: string }> {
  const folder = join(modelsDir, source.folder)
  let names: string[]
  try {
    names = (await readdir(folder)).filter((n) => n.endsWith(source.suffix))
  } catch (err: unknown) {
    const code = errorCode(err)
    return code === 'ENOENT' ? { entries: [], skipped: [], hadFiles: false } : { unreadable: code }
  }
  const entries: (AcceleratorVerdictEntry & { readonly writtenAtMs: number })[] = []
  const skipped: { file: string; reason: string }[] = []
  for (const name of names.toSorted()) {
    const parts = splitName(name, source.suffix)
    if (parts === null) {
      skipped.push({ file: name, reason: 'the file name does not carry a model and a device' })
      continue
    }
    try {
      const path = join(folder, name)
      const [raw, st] = await Promise.all([readFile(path, 'utf8'), stat(path)])
      const json: unknown = JSON.parse(raw)
      const base = {
        model: parts.model,
        format: source.format,
        device: parts.device,
        deviceKey: `${source.format}:${parts.device.toLowerCase()}`,
        writtenAtMs: st.mtimeMs,
      }
      if (source.format === 'openvino') {
        const file = OpenvinoFileSchema.parse(json)
        const parsed = normalise(file, file.key.env ?? null, scrub)
        const staleReason = await openvinoStale(modelsDir, file.key.model)
        entries.push({ ...base, ...parsed, staleReason })
      } else {
        const file = CoremlFileSchema.parse(json)
        const parsed = normalise(file, file.key.os ?? null, scrub)
        const staleReason = await coremlStale(modelsDir, parts.model, file.key.fingerprint)
        entries.push({ ...base, ...parsed, staleReason })
      }
    } catch (err: unknown) {
      skipped.push({
        file: name,
        reason:
          err instanceof z.ZodError
            ? 'the file is not a verdict the probes write'
            : errorReason(err),
      })
    }
  }
  return { entries, skipped, hadFiles: names.length > 0 }
}

function errorReason(err: unknown): string {
  if (err instanceof SyntaxError) return 'the file is not valid JSON'
  return `the file could not be read (${errorCode(err)})`
}

/**
 * A verdict measured under a different runtime than the newest verdict of its
 * format is history: something newer ran, under another OpenVINO / driver /
 * macOS build. The runtime that runs NOW is not known to this process, so the
 * newest written verdict stands in for it.
 */
function markRuntimeChanged(
  entries: readonly (AcceleratorVerdictEntry & { readonly writtenAtMs: number })[],
): AcceleratorVerdictEntry[] {
  const newest = new Map<ProbeFormat, { runtime: string | null; at: number }>()
  for (const e of entries) {
    if (e.runtime === null) continue
    const seen = newest.get(e.format)
    if (seen === undefined || e.writtenAtMs > seen.at) {
      newest.set(e.format, { runtime: e.runtime, at: e.writtenAtMs })
    }
  }
  return entries.map(({ writtenAtMs: _written, ...entry }) => {
    const current = newest.get(entry.format)?.runtime ?? null
    const changed = entry.runtime !== null && current !== null && entry.runtime !== current
    return entry.staleReason === null && changed
      ? { ...entry, staleReason: 'runtime-changed' }
      : entry
  })
}

/** The saved verdicts of this node, from its models folder. */
export async function readAcceleratorVerdicts(
  modelsDir: string,
): Promise<AcceleratorVerdictsResult> {
  const scrub = makeScrub(modelsDir)
  const all: (AcceleratorVerdictEntry & { readonly writtenAtMs: number })[] = []
  const skipped: { file: string; reason: string }[] = []
  let anyFiles = false
  for (const source of SOURCES) {
    const found = await collect(modelsDir, source, scrub)
    if ('unreadable' in found) {
      return {
        status: 'unreadable',
        reason: `the ${source.format} verdict folder could not be read (${found.unreadable})`,
      }
    }
    all.push(...found.entries)
    skipped.push(...found.skipped)
    anyFiles ||= found.hadFiles
  }
  if (!anyFiles) return { status: 'none-recorded' }
  return { status: 'read', entries: markRuntimeChanged(all), skipped }
}
