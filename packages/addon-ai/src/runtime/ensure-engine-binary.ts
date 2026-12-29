/**
 * `ensureEngineBinary`: a runnable binary of an engine on this node. A working one on the PATH wins,
 * then the cached one of the pinned version, then the pinned release asset is downloaded and checked
 * against its sha256.
 *
 * The cache is keyed by version (`<binDir>/<version>/<binary>`), so moving a pin downloads again.
 * An engine is one row of {@link ENGINES}: its files per platform and accelerator. A platform with
 * no row has no download, and runs the engine only when the machine has it installed.
 *
 * All IO is injected, so the resolution is unit-testable with no network or subprocess. The default
 * extractor unpacks the whole archive: the binary ships with its shared libraries.
 */
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { AiAccelerator, AiEngineId, IScopedLogger } from '@dominevo/types'
import { orStop } from './or-stop.js'
import { fileSha256 as defaultFileSha256 } from './sha256.js'

/** Which engine, for which machine. */
export interface EngineTarget {
  readonly engine: AiEngineId
  readonly platform: string
  readonly arch: string
  readonly accelerator: AiAccelerator
}

interface PinnedAsset {
  readonly fileName: string
  readonly sha256: string
}

interface EngineFiles {
  readonly version: string
  /** The name of the binary, on the PATH and in the archive. */
  readonly binary: string
  readonly releaseBase: string
  /** By `<platform>/<arch>/<accelerator>`. */
  readonly assets: Readonly<Record<string, PinnedAsset>>
}

/** Digests from the release's own `digest` field. */
const LLAMA_CPP: EngineFiles = {
  version: 'b10025',
  binary: 'llama-server',
  releaseBase: 'https://github.com/ggml-org/llama.cpp/releases/download',
  assets: {
    'linux/x64/cpu': {
      fileName: 'llama-b10025-bin-ubuntu-x64.tar.gz',
      sha256: '6d8fe90c31b46f43da2728d6a5059d90000857cef5bedd2878fad2494890d0cf',
    },
    'darwin/arm64/apple': {
      fileName: 'llama-b10025-bin-macos-arm64.tar.gz',
      sha256: '674b3cd292f878c8e2a578ac0fad3f86baa0fd2c433a0cec8c2a8071ba2811cd',
    },
  },
}

const ENGINES: Readonly<Record<AiEngineId, EngineFiles>> = { 'llama-cpp': LLAMA_CPP }

export interface EngineAsset extends PinnedAsset {
  readonly version: string
  readonly url: string
}

function normalizeArch(arch: string): string {
  return arch === 'x86_64' ? 'x64' : arch
}

/** What computes on a machine: the graphics part of an Apple chip, and always the processor. */
export function acceleratorsOf(platform: string, arch: string): readonly AiAccelerator[] {
  return platform === 'darwin' && normalizeArch(arch) === 'arm64' ? ['apple', 'cpu'] : ['cpu']
}

/** This machine, with the best accelerator it has. */
export function thisMachine(engine: AiEngineId): EngineTarget {
  const [accelerator = 'cpu'] = acceleratorsOf(process.platform, process.arch)
  return { engine, platform: process.platform, arch: process.arch, accelerator }
}

/** The pinned download of an engine for a machine; `null` = there is none. */
export function engineAsset(target: EngineTarget): EngineAsset | null {
  const { version, releaseBase, assets } = ENGINES[target.engine]
  const pinned = assets[`${target.platform}/${normalizeArch(target.arch)}/${target.accelerator}`]
  if (pinned === undefined) return null
  return { ...pinned, version, url: `${releaseBase}/${version}/${pinned.fileName}` }
}

export function cachedBinaryPath(binDir: string, engine: AiEngineId): string {
  const { version, binary } = ENGINES[engine]
  return path.join(binDir, version, binary)
}

/**
 * Where this machine gets an engine from: `managed` = a pinned download exists, `system` = it does
 * not and the engine is installed on the machine, `null` = neither.
 */
export async function engineSource(
  target: EngineTarget,
  probe: (bin: string) => Promise<boolean> = defaultProbe,
): Promise<'managed' | 'system' | null> {
  if (engineAsset(target) !== null) return 'managed'
  return (await probe(ENGINES[target.engine].binary)) ? 'system' : null
}

export interface EnsureEngineBinaryDeps {
  readonly binDir: string
  readonly logger: IScopedLogger
  /** The PATH candidate to probe (default: the engine's binary); null = skip the PATH. */
  readonly pathBinary?: string | null
  readonly probe?: (bin: string) => Promise<boolean>
  readonly download?: (url: string, dest: string, signal: AbortSignal) => Promise<void>
  readonly extract?: (archive: string, destBin: string) => Promise<void>
  readonly fileSha256?: (filePath: string) => Promise<string>
}

async function defaultProbe(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(bin, ['--version'], { stdio: 'ignore' })
      child.on('error', () => resolve(false))
      child.on('exit', (code) => resolve(code === 0 || code === null))
    } catch {
      resolve(false)
    }
  })
}

/** Fetch an archive whole to `dest`, or throw and leave nothing there. */
export async function downloadArchive(
  url: string,
  dest: string,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch(url, { redirect: 'follow', signal })
  if (!res.ok || res.body === null) throw new Error(`download ${url} → ${res.status}`)
  const partial = `${dest}.partial`
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(partial), { signal })
    await fsp.rename(partial, dest)
  } catch (err) {
    await fsp.rm(partial, { force: true })
    throw err
  }
}

async function defaultExtract(archive: string, destBin: string): Promise<void> {
  const destDir = path.dirname(destBin)
  await fsp.mkdir(destDir, { recursive: true })
  // Extract the whole archive so the binary's sibling shared libs land too,
  // stripping the leading `<version>/` archive dir onto destDir.
  await new Promise<void>((resolve, reject) => {
    const child = spawn('tar', ['xzf', archive, '-C', destDir, '--strip-components=1'], {
      stdio: 'ignore',
    })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`tar exit ${code}`))))
  })
}

interface Preparing {
  readonly path: Promise<string>
  readonly controller: AbortController
  waiting: number
}

const inflight = new Map<string, Preparing>()

function prepare(key: string, target: EngineTarget, deps: EnsureEngineBinaryDeps): Preparing {
  const existing = inflight.get(key)
  if (existing !== undefined && !existing.controller.signal.aborted) return existing
  const controller = new AbortController()
  // One that was stopped still has its partial file to remove.
  const stopped = existing?.path.catch(() => undefined) ?? Promise.resolve()
  const started: Preparing = {
    path: stopped.then(() => resolve(target, deps, controller.signal)),
    controller,
    waiting: 0,
  }
  inflight.set(key, started)
  started.path.catch(() => {
    if (inflight.get(key) === started) inflight.delete(key)
  })
  return started
}

/**
 * The engine of a machine, fetched if it is not there: once however many ask. `signal`: the caller
 * stops waiting; the download stops with the last one who waits for it.
 */
export function ensureEngineBinary(
  target: EngineTarget,
  deps: EnsureEngineBinaryDeps,
  signal?: AbortSignal,
): Promise<string> {
  const preparing = prepare(cachedBinaryPath(deps.binDir, target.engine), target, deps)
  preparing.waiting += 1
  if (signal === undefined) return preparing.path
  return orStop(signal, preparing.path).catch((err: unknown) => {
    preparing.waiting -= 1
    if (signal.aborted && preparing.waiting === 0) preparing.controller.abort()
    throw err
  })
}

async function resolve(
  target: EngineTarget,
  deps: EnsureEngineBinaryDeps,
  signal: AbortSignal,
): Promise<string> {
  const { engine } = target
  const probe = deps.probe ?? defaultProbe
  const download = deps.download ?? downloadArchive
  const extract = deps.extract ?? defaultExtract
  const sha256 = deps.fileSha256 ?? defaultFileSha256
  const pathBinary = deps.pathBinary === undefined ? ENGINES[engine].binary : deps.pathBinary

  // (1) A working binary already on PATH wins.
  if (pathBinary !== null && (await probe(pathBinary))) {
    deps.logger.debug('engine resolved from PATH', { meta: { engine, pathBinary } })
    return pathBinary
  }

  // (2) A cached copy of the pinned version that probes ok is reused.
  const cached = cachedBinaryPath(deps.binDir, engine)
  if (await fileExists(cached)) {
    if (await probe(cached)) {
      deps.logger.debug('engine resolved from cache', { meta: { engine, cached } })
      return cached
    }
    await fsp.rm(cached, { force: true })
  }

  // (3) Download → sha verify → extract → chmod → probe.
  const asset = engineAsset(target)
  if (asset === null) {
    throw new Error(`no ${engine} engine for ${target.platform}/${target.arch}`)
  }
  const archivePath = path.join(path.dirname(cached), asset.fileName)
  await fsp.mkdir(path.dirname(archivePath), { recursive: true })
  deps.logger.info('downloading an engine', { meta: { engine, url: asset.url } })
  await download(asset.url, archivePath, signal)
  signal.throwIfAborted()

  const digest = await sha256(archivePath)
  if (digest !== asset.sha256) {
    await fsp.rm(archivePath, { force: true })
    throw new Error(`${engine} sha256 mismatch: expected ${asset.sha256}, got ${digest}`)
  }

  await extract(archivePath, cached)
  await fsp.chmod(cached, 0o755).catch(() => undefined)
  if (!(await probe(cached))) {
    throw new Error(`${engine} failed to run after download`)
  }
  return cached
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p)
    return true
  } catch {
    return false
  }
}
