/** The scans and the look at the folders, which need each other: a folder that is back asks for a scan. */
import { type LibraryHealthDeps, LibraryHealthReader } from './library-health.js'
import { ScanController, type ScanReport } from './scan-controller.js'
import type { ScanDeps } from './scanner.js'
import type { ResolvedSources } from './settings.js'

export interface WatchedScansDeps {
  readonly scan: ScanDeps
  readonly sources: () => Promise<ResolvedSources>
  readonly folders: Pick<LibraryHealthDeps, 'look' | 'filled' | 'limit'>
  /** After every scan, once its folders were looked at. */
  readonly afterScan: (scan: ScanReport) => Promise<void>
}

export interface WatchedScans {
  readonly scans: ScanController
  readonly health: LibraryHealthReader
}

export function createWatchedScans({
  scan,
  sources,
  folders,
  afterScan,
}: WatchedScansDeps): WatchedScans {
  const { logger, arrFetch, now } = scan
  const health = new LibraryHealthReader({
    ...folders,
    sources,
    arrFetch,
    rescan: () => {
      scans.start('folder-back')
    },
    now,
    logger,
  })
  const scans = new ScanController(scan, sources, logger, async (report) => {
    await health.observe(report)
    await afterScan(report)
  })
  return { scans, health }
}
