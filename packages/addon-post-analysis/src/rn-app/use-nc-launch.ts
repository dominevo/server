import { useMemo } from 'react'
import * as kit from '@dominevo/viewer-kit'
import { supportsLaunchParams } from './nc-kit-gate.js'
import { NO_LAUNCH, parseLaunch, type NcLaunch } from './nc-launch.js'
import type { NcRole } from './nc-model.js'

/** Fixed for the life of the bundle: a viewer does not gain exports while running, so the hook order is stable. */
const HAS_LAUNCH = supportsLaunchParams(kit)
const NO_PARAMS: Readonly<Record<string, string>> = {}

/** The place the app was opened at; nothing on a viewer older than host API 10. */
export function useNcLaunch(role: NcRole, phone: boolean): NcLaunch {
  const params = HAS_LAUNCH ? kit.useKitLaunchParams() : NO_PARAMS
  return useMemo(
    () => (HAS_LAUNCH ? parseLaunch(params, { role, phone }) : NO_LAUNCH),
    [params, role, phone],
  )
}
