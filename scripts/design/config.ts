/**
 * The per-user design config, `~/.dominevo/design.json`. It lives outside the
 * repo and holds paths and URLs only, never a credential: hub auth is the
 * `dominevo login` session, GitHub is `gh auth`, Figma is the Figma MCP's own
 * sign-in. Every design command resolves a setting as flag > file > an error
 * that names `npm run design:setup`.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { z } from 'zod'

export const SETUP_COMMAND = 'npm run design:setup'
export const PLANNING_REPO = 'dominevo/planning'

export const designConfigSchema = z.object({
  planningDir: z.string().min(1).optional(),
  hubUrl: z.string().min(1).optional(),
  figmaFileUrl: z.string().min(1).optional(),
  defaultViewports: z.array(z.string().regex(/^\d+x\d+$/)).optional(),
})

export type DesignConfig = z.infer<typeof designConfigSchema>

export type SettingName = keyof DesignConfig

export type Resolved<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string }

export function designConfigPath(home: string = os.homedir()): string {
  return path.join(home, '.dominevo', 'design.json')
}

/** The config at `file`; an absent file is an empty config, an unreadable one an error. */
export function loadDesignConfig(file: string): Resolved<DesignConfig> {
  if (!fs.existsSync(file)) return { ok: true, value: {} }
  try {
    const parsed = designConfigSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')))
    if (parsed.success) return { ok: true, value: parsed.data }
    return {
      ok: false,
      error: `${file} is not a design config (${parsed.error.issues[0]?.message ?? 'invalid'}); re-run ${SETUP_COMMAND}`,
    }
  } catch (err) {
    return {
      ok: false,
      error: `${file} cannot be read (${err instanceof Error ? err.message : String(err)}); re-run ${SETUP_COMMAND}`,
    }
  }
}

/** A readable message for a viewport that is not `WxH`, or null when all are fine. */
export function viewportProblem(viewports: readonly string[]): string | null {
  const bad = viewports.find((v) => !/^\d+x\d+$/.test(v))
  return bad === undefined ? null : `--viewport "${bad}" is not WIDTHxHEIGHT, e.g. 1440x900`
}

export function saveDesignConfig(file: string, config: DesignConfig): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(designConfigSchema.parse(config), null, 2)}\n`, {
    mode: 0o600,
  })
  // `mode` applies only when the file is created: tighten one that already existed.
  fs.chmodSync(file, 0o600)
}

/** A flag wins over the file; with neither, the error names the setup command. */
export function resolveSetting<T>(
  name: SettingName,
  flag: T | undefined,
  fromFile: T | undefined,
): Resolved<T> {
  const value = flag ?? fromFile
  if (value !== undefined) return { ok: true, value }
  return {
    ok: false,
    error: `${name} is not set: pass --${flagName(name)} or run ${SETUP_COMMAND}`,
  }
}

export function flagName(name: SettingName): string {
  switch (name) {
    case 'planningDir':
      return 'planning-dir'
    case 'hubUrl':
      return 'hub'
    case 'figmaFileUrl':
      return 'figma-file'
    case 'defaultViewports':
      return 'viewport'
  }
}

/** `~` and relative paths made absolute, so a config written by hand still works. */
export function expandPath(p: string, home: string = os.homedir()): string {
  if (p === '~') return home
  if (p.startsWith('~/')) return path.join(home, p.slice(2))
  return path.resolve(p)
}
