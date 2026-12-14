/**
 * Stage the viewer's web export into `packages/desktop/viewer-web/`, the
 * directory the `dominevo-viewer` product serves from `dominevo-viewer://app`
 * and `electron-builder.viewer.json` packs (`files: viewer-web/**`).
 *
 * The export is built by the viewer repo (`npm run build:web`, NO base path:
 * the shell serves it from the origin root). This script only copies it, checks
 * it is a viewer export, and writes the bundle manifest beside it through the
 * viewer's own writer (`scripts/lib/viewer-manifest.js`), so the bundled copy
 * and a hub-served copy are described the same way.
 *
 * PURE node:fs / node:path — no server closure is touched here, which is what
 * `check-viewer-build-carries-no-server.ts` keeps true of the viewer product.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { relocateVendorAssets } from './lib/relocate-vendor-assets.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DESKTOP = resolve(HERE, '..')
const REPO = resolve(DESKTOP, '..', '..')

/** Where the shell serves the bundle from, relative to `packages/desktop`. */
export const STAGED_DIR_NAME = 'viewer-web'

/**
 * Recursive copy that follows symlinks and writes REAL files, so nothing in the
 * staged bundle points outside it. (`cpSync({ dereference: true })` still copies
 * a symlink as a link on Node 24, so the walk is done by hand.)
 */
function copyDereferenced(from, to) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const source = join(from, name)
    const target = join(to, name)
    if (statSync(source).isDirectory()) copyDereferenced(source, target)
    else copyFileSync(source, target)
  }
}

/**
 * Copy `from` (a viewer `dist/`) to `to`, replacing whatever was there, and
 * write `viewer-manifest.json`. Returns the manifest, or null when no manifest
 * writer is available (a checkout without the viewer submodule's scripts).
 */
export function stageViewerWeb({ from, to, manifestWriter }) {
  if (!existsSync(join(from, 'index.html'))) {
    throw new Error(
      `${from} has no index.html — build the viewer first: (cd viewer && npm run build:web)`,
    )
  }
  rmSync(to, { recursive: true, force: true })
  copyDereferenced(from, to)
  // Before the manifest: the digests must describe the bytes that ship (planning#1228).
  relocateVendorAssets(to)
  if (manifestWriter === undefined || manifestWriter === null) return null
  const pkg = JSON.parse(readFileSync(join(from, '..', 'package.json'), 'utf8'))
  return manifestWriter({ root: to, version: String(pkg.version), files: manifestWriter.listFiles(to) })
}

function loadManifestWriter() {
  const lib = join(REPO, 'viewer', 'scripts', 'lib', 'viewer-manifest.js')
  if (!existsSync(lib)) return null
  const mod = createRequire(import.meta.url)(lib)
  const write = (args) => mod.writeViewerManifest(args)
  write.listFiles = mod.listFiles
  return write
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fromArg = process.argv.indexOf('--from')
  const from = resolve(fromArg > 0 ? process.argv[fromArg + 1] : join(REPO, 'viewer', 'dist'))
  // `--to` stages somewhere else: the pin workflow stages the hub's desktop export.
  const toArg = process.argv.indexOf('--to')
  const to = toArg > 0 ? resolve(process.argv[toArg + 1]) : join(DESKTOP, STAGED_DIR_NAME)
  const manifest = stageViewerWeb({ from, to, manifestWriter: loadManifestWriter() })
  console.log(
    `staged the viewer web export: ${from} -> ${to}` +
      (manifest ? ` (v${manifest.version}, bridgeContract ${manifest.bridgeContract})` : ' (no manifest writer)'),
  )
}
