#!/usr/bin/env tsx
/**
 * npm run design:catalogue -- --out <dir>
 * npm run design:catalogue -- --update-manifest
 *
 * The design catalogue: every widget Dominevo draws, on every system, with its variants, as one static
 * site (planning#1716). `docs/ui/design-workflow.md` says what goes in it and when.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { commitOf } from '../../ui/shots/lib/run.js'
import { designConfigPath, expandPath, loadDesignConfig, resolveSetting } from '../config.js'
import { type ApprovedDrawing, builtDrawings, readApproved } from './approved.js'
import { readDashboardCode } from './code-registry.js'
import { dashboardEntries } from './dashboard-entries.js'
import {
  DASHBOARD_MANIFEST_FILE,
  manifestText,
  readDashboardManifest,
} from './dashboard-manifest.js'
import { takeDashboardPictures } from './dashboard-pictures.js'
import { NATIVE_ENTRIES, nativeDifference, picturesIn } from './native-entries.js'
import { takeNativePictures } from './native-pictures.js'
import { prepareOut, writeSite } from './site-write.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const USAGE = `usage: npm run design:catalogue -- --out <dir> [options]
       npm run design:catalogue -- --update-manifest

  --out <dir>         where the site goes: empty, or an earlier catalogue
  --viewer <dir>      the viewer whose render tests draw the native pictures (default: ./viewer)
  --native <dir>      native pictures already drawn, instead of drawing them
  --dashboard <dir>   dashboard pictures already taken, instead of taking them
  --approved <dir>    <issue>/approved/ folders (default: design/ of the clone of dominevo/design)
  --update-manifest   write the dashboard manifest again from the code`

const log = (line: string): void => console.log(line)

function updateManifest(): void {
  writeFileSync(path.join(ROOT, DASHBOARD_MANIFEST_FILE), manifestText(readDashboardCode(ROOT)))
  log(`design:catalogue: ${DASHBOARD_MANIFEST_FILE} written from the code`)
}

/** The flag, or `design/` of the clone of dominevo/design `npm run design:setup` was told about. */
function approvedDir(flag: string | undefined): string {
  if (flag !== undefined) return expandPath(flag)
  const config = loadDesignConfig(designConfigPath())
  if (!config.ok) throw new Error(config.error)
  const clone = resolveSetting('designDir', undefined, config.value.designDir)
  if (!clone.ok) throw new Error(`${clone.error}; or give the drawings with --approved <dir>`)
  return path.join(expandPath(clone.value), 'design')
}

function refuseBuilt(approved: readonly ApprovedDrawing[], ids: readonly string[]): void {
  const built = builtDrawings(approved, new Set(ids))
  if (built.length === 0) return
  const names = built.map(({ dir, name, becomes }) => `  ${dir}: "${name}" is ${becomes} now`)
  throw new Error(`the code draws these by now, remove the drawings:\n${names.join('\n')}`)
}

interface SiteFlags {
  readonly out: string
  readonly viewer?: string | undefined
  readonly native?: string | undefined
  readonly dashboard?: string | undefined
  readonly approved?: string | undefined
}

/** Everything that can be wrong with the flags is read before the minutes the pictures take. */
async function buildSite(flags: SiteFlags): Promise<void> {
  const out = expandPath(flags.out)
  const approved = readApproved(approvedDir(flags.approved))
  const dashboard = dashboardEntries(readDashboardManifest(ROOT))
  const entries = [...dashboard.map(({ entry }) => entry), ...NATIVE_ENTRIES]
  refuseBuilt(
    approved,
    entries.map(({ id }) => id),
  )
  prepareOut(out)
  const work = mkdtempSync(path.join(os.tmpdir(), 'design-catalogue-'))
  try {
    const native = flags.native === undefined ? path.join(work, 'native') : expandPath(flags.native)
    if (flags.native === undefined) {
      takeNativePictures(expandPath(flags.viewer ?? path.join(ROOT, 'viewer')), native)
    }
    const taken =
      flags.dashboard === undefined ? path.join(work, 'dashboard') : expandPath(flags.dashboard)
    if (flags.dashboard === undefined) {
      await takeDashboardPictures({ entries: dashboard, out: taken, log })
    }
    const result = writeSite({
      root: ROOT,
      out,
      entries,
      approved,
      pictures: { dashboard: taken, native },
      made: new Date().toISOString().slice(0, 10),
      commit: commitOf(ROOT),
    })
    log(`design:catalogue: ${result.entries} entries, ${result.pictures} pictures: ${result.page}`)
    const unnamed = nativeDifference(picturesIn(native)).missing
    report('entries without a picture', result.missing)
    report('native pictures in no entry (add them to native-*.ts)', unnamed)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The site is written all the same; the run fails, so that nobody publishes it unaware. */
function report(what: string, names: readonly string[]): void {
  if (names.length === 0) return
  console.error(
    `design:catalogue: ${names.length} ${what}:\n${names.map((n) => `  ${n}`).join('\n')}`,
  )
  process.exitCode = 1
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      out: { type: 'string' },
      viewer: { type: 'string' },
      native: { type: 'string' },
      dashboard: { type: 'string' },
      approved: { type: 'string' },
      'update-manifest': { type: 'boolean' },
    },
  })
  if (values['update-manifest'] === true) return updateManifest()
  if (values.out === undefined) throw new Error(USAGE)
  await buildSite({ ...values, out: values.out })
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 2
})
