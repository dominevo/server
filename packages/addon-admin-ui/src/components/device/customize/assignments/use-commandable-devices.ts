/** The devices that bind at least one capability with a command in the vocabulary. */
import { CAP_VOCABULARY_BY_NAME } from '@dominevo/types'
import type { Known } from '../known'
import { useDevicesWithCaps } from './use-devices-with-caps'

const COMMAND_CAPS: readonly string[] = Object.entries(CAP_VOCABULARY_BY_NAME).flatMap(
  ([cap, entry]) => ((entry?.actions?.length ?? 0) > 0 ? [cap] : []),
)

export function useCommandableDevices(enabled: boolean): Known<ReadonlySet<number>> {
  return useDevicesWithCaps(COMMAND_CAPS, enabled)
}
