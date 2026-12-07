/**
 * Who may name a bundled addon tree (`DOMINEVO_BUNDLED_ADDONS_DIR`).
 *
 * The variable seeds addons from a closure on disk and, with it, SKIPS the
 * registry version check. Its only legitimate setter is the desktop shell
 * (`packages/desktop/src/node-env.ts`), whose closure IS the version the app
 * ships. A container never sets it (the Dockerfile deliberately does not); a
 * compose file that did, by hand, seeded addons from the image's closure and
 * bypassed `requires.server` — a node that "installed" and then could not run.
 *
 * The runtime is told apart the way the rest of the node already does it
 * (`detectWrapperIdentity`, D437): only a verdict of `electron` honours the
 * variable. `docker`, `contradictory`, `native` and `unknown` all ignore it —
 * an unidentified shell is never trusted by default.
 *
 * When ignored, the variable is REMOVED from this process's environment, so
 * the other readers (the agent's UI resolver, the host-external import
 * anchors, every forked runner) behave the same without each re-deciding.
 */
import * as fs from 'node:fs'
import {
  detectWrapperIdentity,
  ELECTRON_APP_VERSION_ENV,
  readWrapperProbes,
  type WrapperProbeReadings,
} from './server-root/index.js'

export const BUNDLED_ADDONS_DIR_ENV = 'DOMINEVO_BUNDLED_ADDONS_DIR'

export interface BundledAddonsDirDeps {
  readonly env: NodeJS.ProcessEnv
  readonly probes?: () => WrapperProbeReadings
  readonly exists?: (p: string) => boolean
  readonly warn: (line: string) => void
}

/**
 * The bundled addons dir this node may seed from, or `undefined`. Mutates
 * `deps.env`: an ignored variable is deleted.
 */
export function resolveBundledAddonsDir(deps: BundledAddonsDirDeps): string | undefined {
  const raw = deps.env[BUNDLED_ADDONS_DIR_ENV]
  if (raw === undefined || raw.length === 0) return undefined
  const identity = detectWrapperIdentity({
    ...(deps.probes ?? readWrapperProbes)(),
    electronAppVersion: deps.env[ELECTRON_APP_VERSION_ENV],
    seedVersion: null,
  })
  if (identity.kind !== 'electron') {
    delete deps.env[BUNDLED_ADDONS_DIR_ENV]
    deps.warn(
      `${BUNDLED_ADDONS_DIR_ENV}=${raw} is IGNORED: only the desktop app may seed addons from a ` +
        `bundled tree (this node is "${identity.kind}"); addons come from the registry, judged ` +
        'against the running server version.',
    )
    return undefined
  }
  return (deps.exists ?? fs.existsSync)(raw) ? raw : undefined
}
