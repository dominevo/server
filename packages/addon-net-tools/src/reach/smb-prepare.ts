import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IAddonDepsManager, IScopedLogger, NetShareBackend } from '@dominevo/types'

/** The pip requirements file the SMB worker needs, shipped next to the script. */
export const SMB_REQUIREMENTS = 'requirements-smb.txt'
export const SMB_WORKER_SCRIPT = 'smb_worker.py'

/** `python/` ships inside the package, one or two levels above the built file. */
export function resolveSmbPythonDir(fromUrl: string = import.meta.url): string | null {
  const here = dirname(fileURLToPath(fromUrl))
  for (const candidate of [
    join(here, '..', 'python'),
    join(here, '..', '..', 'python'),
    join(here, 'python'),
  ])
    if (existsSync(join(candidate, SMB_WORKER_SCRIPT))) return candidate
  return null
}

/** What the SMB client is on this node right now. */
export type SmbPrepareState = Pick<NetShareBackend, 'state' | 'detail'>

/** A subprocess run for the import self-check; a spec supplies one. */
export type RunPython = (
  python: string,
  args: readonly string[],
) => Promise<{ readonly ok: boolean; readonly output: string }>

export interface SmbPrepareDeps {
  readonly deps: Pick<IAddonDepsManager, 'ensurePython' | 'installPythonRequirements'>
  readonly logger: IScopedLogger
  readonly pythonDir: string | null
  readonly runPython: RunPython
  /** Told every state change, so the registry can gain or lose the backend. */
  readonly onState: (state: SmbPrepareState, pythonPath: string | null) => void
}

const unavailable = (detail: string): SmbPrepareState => ({ state: 'unavailable', detail })

/**
 * Make the SMB worker usable: an interpreter, the pinned library, an import self-check. Never
 * throws and is never awaited by `onInitialize`: a pip failure is an `unavailable` answer with
 * its cause, not a runner that does not start.
 */
export async function prepareSmbWorker(d: SmbPrepareDeps): Promise<SmbPrepareState> {
  const finish = (state: SmbPrepareState, python: string | null): SmbPrepareState => {
    d.onState(state, python)
    return state
  }
  d.onState({ state: 'preparing', detail: 'installing the SMB client' }, null)
  if (d.pythonDir === null)
    return finish(unavailable('the SMB worker script is missing from this install'), null)
  try {
    const python = await d.deps.ensurePython()
    if (python === null)
      return finish(
        unavailable(
          'no embedded Python exists for this platform (Windows ARM64 and musl Linux have none)',
        ),
        null,
      )
    try {
      await d.deps.installPythonRequirements(join(d.pythonDir, SMB_REQUIREMENTS))
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      d.logger.warn('net-tools: pip could not install the SMB client', { meta: { detail: why } })
      return finish(
        unavailable(
          `pip could not install the SMB client (is the package index reachable?): ${why.slice(-160)}`,
        ),
        null,
      )
    }
    const check = await d.runPython(python, ['-I', '-c', 'import smbclient'])
    if (!check.ok)
      return finish(
        unavailable(`the SMB client does not import: ${check.output.trim().slice(-200)}`),
        null,
      )
    d.logger.info('net-tools: the SMB client is ready')
    return finish({ state: 'ready', detail: '' }, python)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    d.logger.warn('net-tools: the SMB client could not be prepared', { meta: { detail } })
    return finish(unavailable(detail), null)
  }
}

/** The self-check as a real subprocess. */
export const runPythonProcess: RunPython = (python, args) =>
  new Promise((resolve) => {
    execFile(python, [...args], { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ ok: err === null, output: `${stdout}${stderr}` }),
    )
  })

export interface SmbRuntimeDeps {
  readonly prepare: Omit<SmbPrepareDeps, 'onState'>
  /** Registers the backend built for a ready interpreter, or removes it. */
  readonly onReady: (python: string | null) => void
}

/** The state cell of the SMB client on this node and the two ways to move it: start and retry. */
export interface SmbRuntime {
  advert(): NetShareBackend
  /** Starts preparing; resolves when done. Callers never await it on the init path. */
  start(): Promise<void>
  /** Starts again only from `unavailable`; in any other state it answers the current state and changes nothing. */
  retry(): Promise<void>
}

export function createSmbRuntime(d: SmbRuntimeDeps): SmbRuntime {
  let current: SmbPrepareState = {
    state: 'preparing',
    detail: 'the SMB client has not started yet',
  }
  let running: Promise<void> | null = null
  const run = (): Promise<void> => {
    if (running !== null) return running
    running = prepareSmbWorker({
      ...d.prepare,
      onState: (state, python) => {
        current = state
        d.onReady(state.state === 'ready' ? python : null)
      },
    })
      .then(() => undefined)
      .finally(() => {
        running = null
      })
    return running
  }
  return {
    advert: () => ({ protocol: 'smb', client: 'python', ...current }),
    start: run,
    retry: () => (current.state === 'unavailable' ? run() : Promise.resolve()),
  }
}
