import {
  defineEntryKind,
  entryBody,
  RecordIntegrationInstances,
  type RecordsAccess,
} from '@dominevo/types'
import type { z } from 'zod'

export const dlnaConnectionsEntryKind = defineEntryKind('connections', {
  title: 'DLNA integrations',
  schema: entryBody({}),
  writeTrigger: 'an operator adds or removes a DLNA integration',
})
export type DlnaConnectionBody = z.infer<typeof dlnaConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const dlnaRecordKinds = {
  connections: dlnaConnectionsEntryKind,
} as const

/**
 * A DLNA integration is a name and nothing else: each renderer owns its address, so the integration is
 * the owner the renderers are stamped with and the place "Add device" scans from.
 */
export function buildDlnaInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
): RecordIntegrationInstances<DlnaConnectionBody> {
  return new RecordIntegrationInstances<DlnaConnectionBody>(records, dlnaConnectionsEntryKind, {
    description: {
      role: 'devices',
      discovery: { mode: 'lan', scopedToInstance: false },
      instanceMode: 'single',
      kind: 'connection',
      canTest: false,
      kinds: [
        {
          id: 'connection',
          label: 'DLNA',
          functionCap: 'device-provider',
          role: 'devices',
          addDevice: 'scan',
        },
      ],
    },
    formSchema: () => ({ sections: [] }),
    initialBody: (name): DlnaConnectionBody => ({ name }),
    configured: () => true,
    onChanged: () => undefined,
  })
}
