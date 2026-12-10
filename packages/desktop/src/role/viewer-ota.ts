/**
 * The viewer OTA client (planning#1109): the shell fetches the hub's desktop
 * viewer export (`<hub>/viewer/desktop/`), keeps it under `<userData>/viewer-ota/<version>/`
 * and serves it from `dominevo-viewer://app` in place of the packed copy.
 *
 * The decisions are pure (`viewer-ota-policy.ts`, `viewer-ota-state.ts`); this
 * class only moves bytes through ports (disk, network, clock) and logs every
 * decision it takes, so each of them is specced without Electron.
 *
 * A downloaded bundle never replaces the page under the user: it waits as
 * `pending` and is promoted by the next DOCUMENT request (a reload or a launch).
 * A promoted bundle is on probation: if its page does not report ready within
 * 20 s (or fails to load) it is rolled back and its version is blacklisted.
 */
import { join } from 'node:path'
import {
  MAX_VIEWER_MANIFEST_BYTES,
  decideRollback,
  decideUpdate,
  diffManifest,
  isDocumentRequest,
  parseViewerManifest,
  type ViewerManifest,
} from './viewer-ota-policy'
import {
  assessLaunch,
  confirmProbation,
  noteCleanShutdown,
  parseOtaState,
  promotePending,
  rollBack,
  versionsToKeep,
  withPending,
  type ViewerOtaState,
} from './viewer-ota-state'

export const VIEWER_OTA_CHECK_INTERVAL_MS = 30 * 60 * 1000
export const VIEWER_DESKTOP_PATH = '/viewer/desktop'
const MANIFEST_FILE = 'viewer-manifest.json'
const STATE_FILE = 'state.json'
const TMP_PREFIX = '.tmp-'

export interface ViewerOtaFs {
  readBytes(path: string): Uint8Array | null
  /** Writes the file, creating parent directories. */
  writeBytes(path: string, bytes: Uint8Array): void
  rename(from: string, to: string): void
  /** Removes a file or a directory tree; absent is fine. */
  remove(path: string): void
  /** Names of the direct subdirectories; empty when the directory is absent. */
  listDirs(path: string): readonly string[]
}

export interface ViewerOtaFetchResult {
  readonly status: number
  readonly bytes: Uint8Array
}

export interface ViewerOtaPorts {
  /** `<userData>/viewer-ota`. */
  readonly root: string
  /** The packed viewer export inside the app. */
  readonly packedRoot: string
  readonly packedVersion: string | null
  /** This shell's `DESKTOP_BRIDGE_API`. */
  readonly supportedContract: number
  readonly fs: ViewerOtaFs
  /** Must refuse (throw) a body larger than `maxBytes` BEFORE buffering it. */
  readonly fetchBytes: (url: string, maxBytes: number) => Promise<ViewerOtaFetchResult>
  readonly sha256: (bytes: Uint8Array) => string
  readonly now: () => number
  readonly schedule: (callback: () => void, delayMs: number) => void
  /** A promoted bundle was taken back: reload the page so it is served again. */
  readonly onRolledBack: () => void
  readonly log: (line: string) => void
}

export type ViewerOtaCheckOutcome =
  | { readonly kind: 'skipped'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'downloaded'; readonly version: string }

const decoder = new TextDecoder()
const encoder = new TextEncoder()

export class ViewerOta {
  private state: ViewerOtaState
  private checking = false
  private promotedAtMs = 0
  private failed = false

  constructor(private readonly ports: ViewerOtaPorts) {
    this.state = this.loadState()
    const launch = assessLaunch(this.state)
    if (launch.kind === 'give-up') {
      const bad = this.state.probation
      this.state = rollBack(this.state)
      this.saveState()
      ports.log(
        `[viewer-ota] rolled back ${bad}: two launches in a row ended before it reached ready; ` +
          `serving ${this.state.active ?? 'the packed copy'}`,
      )
    } else if (launch.kind === 'clean-quit' || launch.kind === 'unproven') {
      this.state = launch.state
      this.saveState()
      ports.log(
        launch.kind === 'clean-quit'
          ? `[viewer-ota] ${this.state.probation} was on probation at a clean quit; kept, not counted`
          : `[viewer-ota] ${this.state.probation} was unproven at the last launch ` +
              `(${this.state.probationLaunches} of 1 allowed); kept`,
      )
      this.armProbation()
    }
    this.prune()
  }

  /** The directory the scheme serves from right now. */
  activeRoot(): string {
    const { active } = this.state
    if (active === null) return this.ports.packedRoot
    const dir = join(this.ports.root, active)
    if (this.ports.fs.readBytes(join(dir, 'index.html')) !== null) return dir
    this.ports.log(`[viewer-ota] ${active} is missing on disk; serving the packed copy`)
    return this.ports.packedRoot
  }

  /** The shell is quitting cleanly: a bundle still on probation is not blamed for it. */
  noteShutdown(): void {
    const next = noteCleanShutdown(this.state)
    if (next === this.state) return
    this.state = next
    this.saveState()
  }

  private armProbation(): void {
    this.promotedAtMs = this.ports.now()
    this.failed = false
    this.ports.schedule(() => this.evaluateProbation(), 20_000)
  }

  /**
   * Call for every request the scheme gets. A request for the viewer DOCUMENT
   * applies a waiting bundle, unless the bundle served now is still unproven.
   * `destination` is the fetch destination when the host knows it.
   */
  onRequest(requestUrl: string, destination?: string): void {
    if (this.state.pending === null || this.state.probation !== null) return
    if (!isDocumentRequest(requestUrl, destination)) return
    const version = this.state.pending
    this.state = promotePending(this.state)
    this.saveState()
    this.ports.log(`[viewer-ota] applied ${version} (previous: ${this.state.previous ?? 'packed'})`)
    this.armProbation()
    this.prune()
  }

  /** The page of the active bundle finished loading. */
  reportReady(): void {
    if (this.state.probation === null) return
    this.ports.log(`[viewer-ota] ${this.state.probation} reached ready; kept`)
    this.state = confirmProbation(this.state)
    this.saveState()
  }

  /** The page failed to load or its renderer died. */
  reportFailed(reason: string): void {
    if (this.state.probation === null) return
    this.failed = true
    this.ports.log(`[viewer-ota] ${this.state.probation} failed before ready: ${reason}`)
    this.evaluateProbation()
  }

  private evaluateProbation(): void {
    if (this.state.probation === null) return
    const verdict = decideRollback({
      appliedAtMs: this.promotedAtMs,
      nowMs: this.ports.now(),
      ready: false,
      failed: this.failed,
    })
    if (verdict !== 'rollback') return
    const bad = this.state.probation
    this.state = rollBack(this.state)
    this.saveState()
    this.ports.log(
      `[viewer-ota] rolled back ${bad} (no ready signal); blacklisted; serving ` +
        `${this.state.active ?? 'the packed copy'}`,
    )
    this.prune()
    this.ports.onRolledBack()
  }

  /** Ask the hub whether a newer bundle exists, and fetch it when it does. */
  async check(hubOrigin: string): Promise<ViewerOtaCheckOutcome> {
    if (this.checking) return { kind: 'skipped', reason: 'a check is already running' }
    this.checking = true
    try {
      return await this.runCheck(hubOrigin)
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error)
      this.ports.log(`[viewer-ota] check against ${hubOrigin} failed: ${reason}`)
      return { kind: 'failed', reason }
    } finally {
      this.checking = false
    }
  }

  private async runCheck(hubOrigin: string): Promise<ViewerOtaCheckOutcome> {
    const base = `${hubOrigin}${VIEWER_DESKTOP_PATH}`
    const served = this.state.active ?? this.ports.packedVersion ?? '0'
    const response = await this.ports.fetchBytes(
      `${base}/${MANIFEST_FILE}`,
      MAX_VIEWER_MANIFEST_BYTES,
    )
    if (response.status !== 200) {
      const reason = `the hub answered ${response.status} for the desktop manifest`
      this.ports.log(`[viewer-ota] checked ${hubOrigin}: skipped, ${reason}`)
      return { kind: 'skipped', reason }
    }
    const text = decoder.decode(response.bytes)
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return this.fail(hubOrigin, 'the desktop manifest is not JSON')
    }
    const parsed = parseViewerManifest(raw)
    if (!parsed.ok) return this.fail(hubOrigin, `the desktop manifest is invalid: ${parsed.reason}`)
    const remote = parsed.manifest
    const decision = decideUpdate({
      remote,
      servedVersion: served,
      packedVersion: this.ports.packedVersion,
      pendingVersion: this.state.pending,
      blacklist: this.state.blacklist,
      supportedContract: this.ports.supportedContract,
    })
    if (decision.action === 'skip') {
      this.ports.log(
        `[viewer-ota] checked ${hubOrigin}: skipped (${decision.reason}) ${decision.detail}`,
      )
      return { kind: 'skipped', reason: decision.reason }
    }
    this.ports.log(`[viewer-ota] checked ${hubOrigin}: ${remote.version} is newer than ${served}`)
    return this.download(base, remote, text)
  }

  private fail(hubOrigin: string, reason: string): ViewerOtaCheckOutcome {
    this.ports.log(`[viewer-ota] checked ${hubOrigin}: refused, ${reason}`)
    return { kind: 'failed', reason }
  }

  private async download(
    base: string,
    remote: ViewerManifest,
    manifestText: string,
  ): Promise<ViewerOtaCheckOutcome> {
    const { fs, root } = this.ports
    const baseRoot = this.activeRoot()
    const have = new Map<string, string>()
    for (const file of remote.files) {
      const bytes = fs.readBytes(join(baseRoot, file.path))
      if (bytes !== null) have.set(file.path, this.ports.sha256(bytes))
    }
    const diff = diffManifest(remote, have)
    const tmp = join(root, `${TMP_PREFIX}${remote.version}`)
    fs.remove(tmp)
    try {
      for (const file of diff.reuse) {
        const bytes = fs.readBytes(join(baseRoot, file.path))
        if (bytes === null) throw new Error(`${file.path} vanished from the current bundle`)
        fs.writeBytes(join(tmp, file.path), bytes)
      }
      for (const file of diff.download) {
        const url = `${base}/${file.path.split('/').map(encodeURIComponent).join('/')}`
        const response = await this.ports.fetchBytes(url, file.size)
        if (response.status !== 200)
          throw new Error(`${file.path}: the hub answered ${response.status}`)
        if (response.bytes.length !== file.size) {
          throw new Error(
            `${file.path}: ${response.bytes.length} bytes, the manifest says ${file.size}`,
          )
        }
        if (this.ports.sha256(response.bytes) !== file.sha256) {
          throw new Error(`${file.path}: sha256 does not match the manifest`)
        }
        fs.writeBytes(join(tmp, file.path), response.bytes)
      }
      fs.writeBytes(join(tmp, MANIFEST_FILE), encoder.encode(manifestText))
      const target = join(root, remote.version)
      fs.remove(target)
      fs.rename(tmp, target)
    } catch (error: unknown) {
      fs.remove(tmp)
      const reason = error instanceof Error ? error.message : String(error)
      this.ports.log(`[viewer-ota] download of ${remote.version} abandoned: ${reason}`)
      return { kind: 'failed', reason }
    }
    this.state = withPending(this.state, remote.version)
    this.saveState()
    this.prune()
    this.ports.log(
      `[viewer-ota] downloaded ${remote.version}: ${diff.download.length} file(s) fetched, ` +
        `${diff.reuse.length} reused; applies on the next reload or launch`,
    )
    return { kind: 'downloaded', version: remote.version }
  }

  private loadState(): ViewerOtaState {
    const bytes = this.ports.fs.readBytes(join(this.ports.root, STATE_FILE))
    if (bytes === null) return parseOtaState(null)
    try {
      return parseOtaState(JSON.parse(decoder.decode(bytes)))
    } catch {
      this.ports.log('[viewer-ota] state file unreadable; starting from the packed copy')
      return parseOtaState(null)
    }
  }

  private saveState(): void {
    this.ports.fs.writeBytes(
      join(this.ports.root, STATE_FILE),
      encoder.encode(JSON.stringify(this.state)),
    )
  }

  /** Keep the active, previous and pending versions; drop every other directory. */
  private prune(): void {
    const keep = versionsToKeep(this.state)
    for (const name of this.ports.fs.listDirs(this.ports.root)) {
      if (keep.has(name) || (this.checking && name.startsWith(TMP_PREFIX))) continue
      this.ports.fs.remove(join(this.ports.root, name))
      this.ports.log(`[viewer-ota] removed old bundle ${name}`)
    }
  }
}
