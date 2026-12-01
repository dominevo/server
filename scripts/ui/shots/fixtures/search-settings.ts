/**
 * The admin global search, open on a query that matches settings: a bootstrap section and field,
 * a cluster-scope field drawn on Cluster -> Settings, a node-scope section with no feature page
 * (the Addons fallback) and a hit found only in a description. Invented data (planning#810).
 */
import { defineFixtures } from './_define'

const BOOTSTRAP = { addonId: 'system-config', cap: 'bootstrap', scope: 'bootstrap' }

export default defineFixtures({
  area: 'search-settings',
  description: 'Global search results over system and addon settings',
  handlers: {
    'addonSettings.listSettingsIndex': {
      errors: [],
      entries: [
        {
          ...BOOTSTRAP,
          sectionId: 'server',
          section: { title: 'Server' },
          label: 'Server',
        },
        {
          ...BOOTSTRAP,
          sectionId: 'server',
          section: { title: 'Server' },
          fieldKey: 'server.name',
          label: 'Server name',
          description: 'Shown in the sidebar and the browser tab',
        },
        {
          addonId: 'pipeline-orchestrator',
          cap: 'pipeline-orchestrator',
          scope: 'cluster',
          sectionId: 'failover',
          section: { title: 'Failover' },
          fieldKey: 'failoverTimeoutMs',
          label: 'Failover timeout',
          description: 'How long a node may stay silent before its work moves',
        },
        {
          addonId: 'recorder',
          cap: 'recording',
          scope: 'node',
          sectionId: 'retention',
          section: { title: 'Retention' },
          fieldKey: 'keepDays',
          label: 'Keep recordings',
          description: 'Days before a clip is removed; the server name is not involved',
        },
      ],
    },
  },
})
