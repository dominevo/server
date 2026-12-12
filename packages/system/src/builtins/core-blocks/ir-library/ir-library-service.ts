/**
 * The `ir-library` provider of core-blocks (planning#1130): the Flipper-IRDB
 * and SmartIR code databases, fetched server-side with a bounded cache, so the
 * admin UI no longer reads a library from the browser. The parsers and the
 * name → role matching are the ones in `@dominevo/types` the whole-file import
 * uses; nothing is duplicated here.
 */
import {
  flipperIrTable,
  type IIrLibraryProvider,
  type IrLibraryCommandOut,
  type IrLibraryEntry,
  type IrLibraryError,
  type IrLibraryFileSummary,
  type IrLibrarySource,
  type IrLibraryFormat,
  IrCodecError,
  irLibraryCoverage,
  type IScopedLogger,
  parseFlipperIr,
  parseSmartIr,
  type RemoteCommandTable,
  type SkippedCommand,
} from '@dominevo/types'
import { GithubTree, IrLibraryFailure, MAX_CACHED_FILES, type TreeFile } from './github-tree.js'

const MAX_SEARCH_RESULTS = 100

interface ParsedFile {
  readonly name: string
  readonly commands: readonly IrLibraryCommandOut[]
  readonly skipped: readonly { readonly name: string; readonly reason: string }[]
}

interface SourceSpec {
  readonly id: string
  readonly label: string
  readonly format: IrLibraryFormat
  readonly repo: string
  readonly branch: string
  /** Repo-relative folder the source starts at; '' is the repo root. */
  readonly root: string
  readonly extension: string
}

const SOURCES: readonly SourceSpec[] = [
  {
    id: 'flipper-irdb',
    label: 'Flipper-IRDB',
    format: 'flipper',
    repo: 'Lucaslhm/Flipper-IRDB',
    branch: 'main',
    root: '',
    extension: '.ir',
  },
  {
    id: 'smartir',
    label: 'SmartIR',
    format: 'smartir',
    repo: 'smartHomeHub/SmartIR',
    branch: 'master',
    root: 'codes/media_player',
    extension: '.json',
  },
]

export interface IrLibraryServiceOptions {
  readonly fetchFn?: typeof fetch
  readonly now?: () => number
  readonly logger: IScopedLogger
  /** The addon that provides this cap, reported on every source so callers can pin it. */
  readonly addonId: string
  readonly treeTtlMs?: number
}

type Failed = { readonly status: 'failed'; readonly error: IrLibraryError }

function malformed(message: string): IrLibraryFailure {
  return new IrLibraryFailure({ reason: 'invalid-file', message })
}

function notFound(message: string): IrLibraryFailure {
  return new IrLibraryFailure({ reason: 'not-found', message })
}

/** `items` mapped with at most `limit` in flight, results in order; stops starting new work after a failure. */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length)
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const index = next
      next += 1
      const item = items[index]
      if (item === undefined) continue
      try {
        results[index] = await run(item)
      } catch (err: unknown) {
        failed = true
        throw err
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const COVERAGE_CONCURRENCY = 4

function parseFile(spec: SourceSpec, fileName: string, text: string): ParsedFile {
  let table: RemoteCommandTable
  let skipped: SkippedCommand[]
  let name = fileName
  try {
    if (spec.format === 'flipper') {
      ;({ table, skipped } = flipperIrTable(parseFlipperIr(text)))
    } else {
      const json: unknown = JSON.parse(text)
      ;({ table, skipped } = parseSmartIr(json))
      const origin = table.origin
      const label = [origin?.manufacturer, ...(origin?.models ?? [])].filter(
        (part): part is string => part !== undefined && part !== '',
      )
      if (label.length > 0) name = label.join(' ')
    }
  } catch (err: unknown) {
    if (err instanceof IrCodecError || err instanceof SyntaxError) {
      throw malformed(`Not a valid ${spec.label} file: ${err.message}`)
    }
    throw err
  }
  return {
    name,
    commands: table.commands.map((c) => ({ name: c.name, group: c.group, code: c.payload })),
    skipped: skipped.map((s) => ({ name: s.name, reason: s.reason })),
  }
}

export class IrLibraryService implements IIrLibraryProvider {
  private readonly trees = new Map<string, GithubTree>()
  private readonly files = new Map<string, ParsedFile>()
  private readonly logger: IScopedLogger
  private readonly fetchFn: typeof fetch
  private readonly now: () => number
  private readonly ttlMs: number | undefined
  private readonly addonId: string

  constructor(options: IrLibraryServiceOptions) {
    this.logger = options.logger
    this.addonId = options.addonId
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? Date.now
    this.ttlMs = options.treeTtlMs
  }

  readonly describe: IIrLibraryProvider['describe'] = async () => {
    const sources: IrLibrarySource[] = []
    for (const spec of SOURCES) {
      const base = {
        id: spec.id,
        label: spec.label,
        format: spec.format,
        addonId: this.addonId,
      }
      try {
        sources.push({ ...base, status: 'ok', categories: await this.categoriesOf(spec) })
      } catch (err: unknown) {
        if (!(err instanceof IrLibraryFailure)) throw err
        this.logFailure(spec.id, 'describe', err)
        sources.push({ ...base, status: 'failed', error: err.error, categories: [] })
      }
    }
    return sources
  }

  readonly browse: IIrLibraryProvider['browse'] = ({ sourceId, path }) =>
    this.guarded(sourceId, 'browse', async (spec) => {
      const files = await this.filesOf(spec)
      const base = path.replace(/^\/+|\/+$/g, '')
      const folder = base === '' ? spec.root : base
      const prefix = folder === '' ? '' : `${folder}/`
      const dirs = new Map<string, IrLibraryEntry>()
      const leaves: IrLibraryEntry[] = []
      for (const file of files) {
        if (!file.path.startsWith(prefix)) continue
        const rest = file.path.slice(prefix.length)
        const slash = rest.indexOf('/')
        if (slash === -1) {
          leaves.push({ kind: 'file', path: file.path, name: rest })
        } else {
          const name = rest.slice(0, slash)
          dirs.set(name, { kind: 'dir', path: `${prefix}${name}`, name })
        }
      }
      const byName = (a: IrLibraryEntry, b: IrLibraryEntry): number => a.name.localeCompare(b.name)
      return {
        status: 'ok' as const,
        entries: [...[...dirs.values()].sort(byName), ...leaves.sort(byName)],
      }
    })

  readonly search: IIrLibraryProvider['search'] = ({ sourceId, query, category }) =>
    this.guarded(sourceId, 'search', async (spec) => {
      const needle = query.trim().toLowerCase()
      const matched: IrLibraryFileSummary[] = []
      let truncated = false
      for (const file of await this.filesOf(spec)) {
        const relative = this.relativeTo(spec, file.path)
        if (category !== undefined && relative.split('/')[0] !== category) continue
        if (needle !== '' && !relative.toLowerCase().includes(needle)) continue
        if (matched.length >= MAX_SEARCH_RESULTS) {
          truncated = true
          break
        }
        matched.push({
          fileId: file.path,
          name: file.path.slice(file.path.lastIndexOf('/') + 1),
          path: file.path,
        })
      }
      return { status: 'ok' as const, files: matched, truncated }
    })

  readonly readFile: IIrLibraryProvider['readFile'] = ({ sourceId, fileId }) =>
    this.guarded(sourceId, 'readFile', async (spec) => {
      const parsed = await this.parsedFile(spec, fileId)
      return {
        status: 'ok' as const,
        fileId,
        name: parsed.name,
        commands: [...parsed.commands],
        skipped: [...parsed.skipped],
      }
    })

  readonly coverage: IIrLibraryProvider['coverage'] = ({ sourceId, fileIds, roleNames }) =>
    this.guarded(sourceId, 'coverage', async (spec) => {
      const files = await mapLimited(fileIds, COVERAGE_CONCURRENCY, async (fileId) => {
        try {
          const parsed = await this.parsedFile(spec, fileId)
          const { served, missing } = irLibraryCoverage(spec.format, parsed.commands, roleNames)
          return { fileId, served, missing }
        } catch (err: unknown) {
          // One unreadable file must not hide the verdict on the others.
          if (!(err instanceof IrLibraryFailure) || err.error.reason !== 'invalid-file') throw err
          this.logFailure(sourceId, 'coverage', err, fileId)
          return { fileId, served: [], missing: [...roleNames] }
        }
      })
      return { status: 'ok' as const, files }
    })

  private relativeTo(spec: SourceSpec, path: string): string {
    return spec.root === '' ? path : path.slice(spec.root.length + 1)
  }

  private async categoriesOf(spec: SourceSpec): Promise<string[]> {
    const names = new Set<string>()
    for (const file of await this.filesOf(spec)) {
      const relative = this.relativeTo(spec, file.path)
      const slash = relative.indexOf('/')
      if (slash > 0) names.add(relative.slice(0, slash))
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  private async filesOf(spec: SourceSpec): Promise<readonly TreeFile[]> {
    const all = await this.treeOf(spec).files()
    const prefix = spec.root === '' ? '' : `${spec.root}/`
    return all.filter(
      (f) => f.path.startsWith(prefix) && f.path.toLowerCase().endsWith(spec.extension),
    )
  }

  private treeOf(spec: SourceSpec): GithubTree {
    const known = this.trees.get(spec.id)
    if (known !== undefined) return known
    const tree = new GithubTree(
      { repo: spec.repo, branch: spec.branch },
      {
        fetchFn: this.fetchFn,
        now: this.now,
        onTruncated: (repo) => {
          this.logger.warn('ir-library: the repository listing was truncated by the host', {
            meta: { sourceId: spec.id, repo },
          })
        },
        onStale: (repo, error) => {
          this.logger.warn('ir-library: a listing refresh failed, the previous listing is served', {
            meta: { sourceId: spec.id, repo, reason: error.reason, message: error.message },
          })
        },
      },
      this.ttlMs,
    )
    this.trees.set(spec.id, tree)
    return tree
  }

  /** A file is immutable per blob sha: cached under it, bounded, oldest out first. */
  private async parsedFile(spec: SourceSpec, fileId: string): Promise<ParsedFile> {
    const entry = (await this.filesOf(spec)).find((f) => f.path === fileId)
    if (entry === undefined) throw notFound(`"${fileId}" is not in ${spec.label}`)
    const key = `${spec.id}:${entry.sha}`
    const hit = this.files.get(key)
    if (hit !== undefined) {
      this.files.delete(key)
      this.files.set(key, hit)
      return hit
    }
    const text = await this.treeOf(spec).readText(entry.path)
    const parsed = parseFile(spec, entry.path.slice(entry.path.lastIndexOf('/') + 1), text)
    this.files.set(key, parsed)
    for (const oldest of this.files.keys()) {
      if (this.files.size <= MAX_CACHED_FILES) break
      this.files.delete(oldest)
    }
    return parsed
  }

  private async guarded<T extends object>(
    sourceId: string,
    operation: string,
    run: (spec: SourceSpec) => Promise<T>,
  ): Promise<T | Failed> {
    const spec = SOURCES.find((s) => s.id === sourceId)
    try {
      if (spec === undefined) {
        throw new IrLibraryFailure({
          reason: 'not-found',
          message: `No code library source "${sourceId}"`,
        })
      }
      return await run(spec)
    } catch (err: unknown) {
      if (!(err instanceof IrLibraryFailure)) throw err
      this.logFailure(sourceId, operation, err)
      return { status: 'failed', error: err.error }
    }
  }

  private logFailure(sourceId: string, operation: string, err: unknown, fileId?: string): void {
    if (!(err instanceof IrLibraryFailure)) return
    this.logger.warn('ir-library: a library read failed', {
      meta: {
        sourceId,
        operation,
        ...(fileId === undefined ? {} : { fileId }),
        reason: err.error.reason,
        message: err.error.message,
        ...(err.error.reason === 'rate-limited' ? { retryAt: err.error.retryAt } : {}),
      },
    })
  }
}
