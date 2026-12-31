import type { AddonMigration, MigrationApiV1 } from '@dominevo/types'

/** The `stream-broker` catalogue (D987), run when the addon initialises. */
export type StreamBrokerMigrationPorts = Pick<MigrationApiV1, 'settings'>

export const DROP_LIVE_WS_SWITCH_ID = 'stream-broker/2026-12-31-drop-live-ws-switch'

/** The switch of the media socket plane, which is always offered now (planning#1368). */
export const RETIRED_LIVE_WS_KEY = 'liveWsEnabled'

export const ADDON_MIGRATIONS: readonly AddonMigration<StreamBrokerMigrationPorts>[] = [
  {
    meta: {
      id: DROP_LIVE_WS_SWITCH_ID,
      owner: 'stream-broker',
      level: 'addon-state',
      seq: 2,
      dependsOn: [],
      store: 'settings',
      scope: 'cluster',
      onFailure: 'tolerate',
      bodyKind: 'procedure',
      description: 'Delete the retired liveWsEnabled setting; the plane is always offered',
      fixtureMark: 'liveWsStreamsPerCamera',
    },
    procedure: async ({ settings }) => {
      const { removed } = await settings.deleteKeys({ keys: [RETIRED_LIVE_WS_KEY] })
      return { outcome: removed.length > 0 ? 'done' : 'already-done', summary: { removed } }
    },
  },
]
