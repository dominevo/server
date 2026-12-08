/**
 * Network -> TURN Servers: one `turn-provider` table (a static server record, invented data).
 */
import { defineFixtures } from './_define'

const FORM = {
  sections: [
    {
      id: 'credentials',
      title: 'Cloudflare Credentials',
      description: 'API credentials for fetching TURN relay tokens from Cloudflare Realtime.',
      fields: [
        {
          type: 'info',
          key: 'turnHelp',
          label: 'How to get the TURN Key ID + API Token',
          format: 'html',
          variant: 'info',
          content:
            '<ul><li>Open <a href="https://dash.cloudflare.com/?to=/:account/realtime/turn/overview" target="_blank" rel="noopener noreferrer">Cloudflare Dashboard → Realtime → TURN</a>.</li>' +
            '<li>The integration calls <code>rtc.live.cloudflare.com/v1/turn/keys/&lt;TokenId&gt;/credentials/generate-ice-servers</code> to mint short-lived ICE credentials per WebRTC session.</li></ul>',
        },
        {
          type: 'text',
          key: 'keyId',
          label: 'TURN Key ID',
          description: 'Token ID of the Realtime TURN app.',
          placeholder: 'a1b2c3d4e5f6...',
        },
        {
          type: 'info',
          key: 'usageHelp',
          label: 'Usage & free quota',
          format: 'html',
          variant: 'info',
          content:
            '<p>Cloudflare TURN credentials endpoint we use (<code>Calls:Read</code> scope) does not return usage. Wiring a live counter requires a token with <code>Account → Analytics → Read</code> scope.</p>',
        },
      ],
    },
  ],
}

export default defineFixtures({
  area: 'turn-servers',
  description: 'TURN Servers table with one static server',
  handlers: {
    'addons.listCapabilityProviders': (i: { capName: string }) => {
      if (i.capName === 'turn-provider') {
        return ['cloudflare', 'coturn'].map((addonId) => ({
          addonId,
          capName: i.capName,
          isActive: true,
        }))
      }
      if (i.capName === 'integration-instances') {
        return ['cloudflare', 'coturn'].map((addonId) => ({
          addonId,
          capName: i.capName,
          isActive: true,
        }))
      }
      return []
    },
    'integrationInstances.describe': { instanceMode: 'multiple', kind: 'turn', canTest: false },
    'integrationInstances.instanceFormSchema': FORM,
    'integrationInstances.listInstances': (i: { addonId: string }) =>
      i.addonId === 'cloudflare'
        ? [
            {
              id: 'turn_001',
              name: 'Cloudflare TURN',
              configured: true,
              kind: 'account',
              status: { state: 'ok', label: 'Reachable' },
              formValues: { keyId: 'a1b2c3d4e5f6' },
            },
          ]
        : [],
    'turnProvider.getTurnServers': [
      { urls: ['turn:203.0.113.7:3478'], username: 'u', credential: 'x' },
    ],
  },
})
