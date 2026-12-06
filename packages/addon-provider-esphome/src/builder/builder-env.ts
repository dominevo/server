import { join } from 'node:path'

/**
 * The Device Builder release the addon installs unless the operator picks another (D1134).
 * Raising it is a package change; nothing is upgraded silently.
 */
export const DEFAULT_BUILDER_VERSION = '1.29.0'

/** `1.29.0`, `1.29.0b2`: a plain release number, so it can never carry a pip option or a path. */
const VERSION_RE = /^\d+(\.\d+){1,3}([abrc]+\d+)?$/

export interface BuilderEnvDeps {
  /** `<dataDir>/builder/envs`: one directory per version, side by side. */
  readonly envsDir: string
  /** The managed Python of the hub (`ctx.deps.ensurePython`), `null` when unavailable. */
  readonly ensurePython: () => Promise<string | null>
  readonly run: (cmd: string, args: readonly string[]) => Promise<void>
  readonly exists: (path: string) => boolean
  readonly remove: (path: string) => void
}

export function isBuilderVersion(version: string): boolean {
  return VERSION_RE.test(version)
}

function binPath(venv: string): string {
  return process.platform === 'win32'
    ? join(venv, 'Scripts', 'esphome-device-builder.exe')
    : join(venv, 'bin', 'esphome-device-builder')
}

function pythonPath(venv: string): string {
  return process.platform === 'win32'
    ? join(venv, 'Scripts', 'python.exe')
    : join(venv, 'bin', 'python')
}

/**
 * The path of the builder executable for `version`, installing it into its own virtual environment
 * on first use. An installed version is never touched again, and a different version never shares
 * a directory with another, so an upgrade is always the operator's choice (D827, D1134).
 */
export async function ensureBuilderEnv(deps: BuilderEnvDeps, version: string): Promise<string> {
  if (!isBuilderVersion(version)) {
    throw new Error(`ESPHome Builder version "${version}" is not a release number such as 1.29.0`)
  }
  const venv = join(deps.envsDir, version)
  const bin = binPath(venv)
  if (deps.exists(bin)) return bin

  const python = await deps.ensurePython()
  if (python === null)
    throw new Error('ESPHome Builder needs the managed Python, which is unavailable')
  try {
    await deps.run(python, ['-m', 'venv', venv])
    await deps.run(pythonPath(venv), [
      '-m',
      'pip',
      'install',
      '--disable-pip-version-check',
      '--quiet',
      `esphome-device-builder[esphome]==${version}`,
    ])
  } catch (err) {
    // A half-built environment must not look installed to the next start.
    deps.remove(venv)
    throw err
  }
  return bin
}
