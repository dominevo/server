/** The composer's declaration of its own rows, as its addon wires it. */
import type { DeclaredDevices, DeclaredDevicesResult, DeviceDeclaration } from '@dominevo/types'

/** Own rows brought up at once: one at a time took over a minute at boot. */
export const DECLARATION_CONCURRENCY = 4

/** Ignored by `DeclaredDevices` whenever `integrationId` is supplied, which is always here. */
const INTEGRATION_NAME_UNUSED = 'Blocks'

export function declareOwnRows(
  declared: Pick<DeclaredDevices, 'reconcile'>,
  integrationId: string,
  declarations: readonly DeviceDeclaration[],
): Promise<DeclaredDevicesResult> {
  return declared.reconcile({
    integrationName: INTEGRATION_NAME_UNUSED,
    integrationId,
    devices: declarations,
    concurrency: DECLARATION_CONCURRENCY,
  })
}
