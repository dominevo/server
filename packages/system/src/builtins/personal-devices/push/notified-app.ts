/** What a platform and a version say of the app behind a push. */
import { compareVersions } from '@dominevo/types'

/** The app of one device, as it registered itself; an empty version was never told. */
export interface NotifiedApp {
  readonly platform: string
  readonly appVersion: string
}

/** Whether the app is at, or past, the version its platform has in the table; never when either is unknown. */
export function reachesVersion(
  since: ReadonlyMap<string, string>,
  { platform, appVersion }: NotifiedApp,
): boolean {
  const first = since.get(platform)
  if (first === undefined || !/^\d+\.\d+\.\d+/.test(appVersion)) return false
  return compareVersions(appVersion, first) >= 0
}
