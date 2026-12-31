/**
 * One block brought to a process of its own: compile, write the package, spawn. Also remembers what
 * it started: the source each runner was built from, and why a runner runs an older build.
 */
import * as path from 'node:path'
import { type CoreBlock, type IScopedLogger, resolveCoreBlockFiles } from '@dominevo/types'
import {
  type BuildStamp,
  blockSourceHash,
  readBuildStamp,
  readBuiltJs,
} from './block-build-stamp.js'
import type { LaunchOutcome } from './block-launch-queue.js'
import { materializeBlock } from './block-package.js'
import type {
  BlockCompileOutcome,
  BlockCompileSource,
  BlockProcessHost,
} from './block-supervisor-ports.js'

export interface BlockLauncherDeps {
  /** Where block packages are materialised. */
  readonly root: string
  readonly host: BlockProcessHost
  readonly compile: (source: BlockCompileSource) => Promise<BlockCompileOutcome>
  readonly compilerStamp?: () => Promise<string>
  readonly logger: IScopedLogger
  readonly report: (blockId: string, status: CoreBlock['status'], error?: string) => Promise<void>
  /** Still to be started, asked again after the compile. */
  readonly stillWanted: (blockId: string) => boolean
  readonly drop: (blockId: string) => Promise<LaunchOutcome>
  /** Why an eligible block runs on its own, when that is something to tell. */
  readonly noteFor: (block: CoreBlock) => string | undefined
}

export class BlockLauncher {
  /**
   * `blockId → updatedAt` of the source last materialised. The only way to know a running block is
   * running YESTERDAY'S code: the process is alive either way, and nothing on disk carries the
   * version. In-memory is correct — a hub restart takes every child with it.
   */
  readonly materialized: Map<string, number> = new Map()
  /**
   * `blockId → why the build now running is not today's compile`: the compile failed and the last
   * good build of the same source runs. Kept here because a runner-state report with no error would
   * otherwise wipe it from the row.
   */
  readonly fallbackNotes: Map<string, string> = new Map()

  constructor(private readonly deps: BlockLauncherDeps) {}

  /** Its runner was stopped: nothing of it is running any more. */
  forget(blockId: string): void {
    this.materialized.delete(blockId)
    this.fallbackNotes.delete(blockId)
  }

  /** Compile, write the package, spawn. Each failure is reported ON the block
   *  — the author asked for this to run, so they are owed the reason it does
   *  not. */
  async launch(block: CoreBlock, link: boolean, restarted: boolean): Promise<LaunchOutcome> {
    const startedAt = performance.now()
    const { files, entry } = resolveCoreBlockFiles(block)
    const source = { code: block.code, files, entry }
    const addonDir = path.join(this.deps.root, block.id)
    const sourceHash = blockSourceHash(source)
    const diskStamp = await readBuildStamp(addonDir)
    const sameSource = diskStamp !== null && diskStamp.source === sourceHash
    const compiler = await this.compilerNow()

    let js: string | undefined
    let stamp: BuildStamp | undefined
    let fallback: string | null = null
    const hostNote = this.deps.noteFor(block)
    let compile: 'skipped' | 'compiled' | 'last-good-build' = 'compiled'
    let compileMs: number | null = null
    this.fallbackNotes.delete(block.id)

    // Built from this very source by this very compiler: nothing to compile.
    const cached =
      sameSource && compiler !== null && diskStamp.compiler === compiler
        ? await readBuiltJs(addonDir)
        : null
    if (cached !== null && diskStamp !== null) {
      js = cached
      stamp = diskStamp
      compile = 'skipped'
      this.deps.logger.info('core block build is current, compile skipped', {
        meta: { blockId: block.id, name: block.name },
      })
    } else {
      const compileAt = performance.now()
      const compiled = await this.deps.compile(source)
      compileMs = elapsedMs(compileAt)
      if (compiled.ok && compiled.js !== undefined) {
        js = compiled.js
        stamp = compiler !== null ? { source: sourceHash, compiler } : undefined
      } else {
        const reason = `the block does not compile: ${compiled.error ?? 'unknown'}`
        // The last good build of THIS source still runs: a compiler that broke
        // on the node (an upgrade, a missing package) must not kill a block
        // that worked yesterday. A different source never falls back — that
        // would run older logic than the operator saved.
        const last = sameSource ? await readBuiltJs(addonDir) : null
        if (last === null || diskStamp === null) {
          await this.deps.report(block.id, 'failed', reason)
          return 'failed'
        }
        js = last
        compile = 'last-good-build'
        stamp = diskStamp
        fallback = `${reason} — running the last good build of this source`
        this.deps.logger.warn('core block compile failed, running the last good build', {
          meta: { blockId: block.id, name: block.name, error: compiled.error ?? 'unknown' },
        })
      }
    }
    // Switched off or deleted while it was compiling, or the hub is stopping.
    if (!this.deps.stillWanted(block.id)) return this.deps.drop(block.id)
    if (fallback !== null) this.fallbackNotes.set(block.id, fallback)
    try {
      const writeAt = performance.now()
      const pkg = await materializeBlock({
        root: this.deps.root,
        blockId: block.id,
        blockName: block.name,
        js,
        files,
        settingsSchema: block.settingsSchema,
        stamp,
      })
      const writeMs = elapsedMs(writeAt)
      const spawnAt = performance.now()
      await this.deps.host.spawn({
        runnerId: pkg.addonId,
        addonId: pkg.addonId,
        addonDir: pkg.addonDir,
      })
      this.materialized.set(block.id, block.updatedAt)
      this.deps.logger.info('core block runner spawned', {
        meta: {
          blockId: block.id,
          name: block.name,
          runnerId: pkg.addonId,
          link,
          restarted,
          compile,
          compileMs,
          writeMs,
          spawnMs: elapsedMs(spawnAt),
          launchMs: elapsedMs(startedAt),
        },
      })
      await this.deps.report(block.id, 'starting', fallback ?? hostNote)
      return 'spawned'
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // A runner that is already up is the outcome we wanted, reached by
      // somebody else — a converge that raced a write, most often. Reporting
      // `failed` there would tell the operator their running block is broken.
      // Same tolerance `ensureForkedRunner` applies to addons.
      if (/already running/i.test(message)) {
        this.materialized.set(block.id, block.updatedAt)
        await this.deps.report(block.id, 'starting', fallback ?? hostNote)
        return 'spawned'
      }
      this.deps.logger.error('core block failed to start', {
        meta: { blockId: block.id, name: block.name, error: message },
      })
      await this.deps.report(block.id, 'failed', `could not start the block: ${message}`)
      return 'failed'
    }
  }

  /** The compiler stamp now, or null when it cannot be named (then nothing is skipped). */
  private async compilerNow(): Promise<string | null> {
    if (this.deps.compilerStamp === undefined) return null
    try {
      return await this.deps.compilerStamp()
    } catch {
      return null
    }
  }
}

function elapsedMs(since: number): number {
  return Math.round(performance.now() - since)
}
