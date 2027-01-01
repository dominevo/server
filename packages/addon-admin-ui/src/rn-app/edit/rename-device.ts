/**
 * The one write of the editor that is not the dashboard: the name of a device on the hub. It is not
 * part of the draft, so it is asked only by a button that says so, and its answer is told as it is.
 */
import type { KitCapClient } from '@dominevo/viewer-kit'

/** `failed`: nobody knows whether the hub renamed it. */
export type RenameOutcome = 'renamed' | 'refused' | 'not-sent' | 'failed'

const RENAME_DEADLINE_MS = 10_000

export async function renameDevice(
  client: KitCapClient,
  deviceId: number,
  name: string,
): Promise<RenameOutcome> {
  try {
    await client.mutate(
      'deviceManager',
      'setName',
      { deviceId, name },
      { deadlineMs: RENAME_DEADLINE_MS },
    )
    return 'renamed'
  } catch (error) {
    const failure =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'failure') : null
    return failure === 'refused' || failure === 'not-sent' ? failure : 'failed'
  }
}
