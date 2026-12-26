/**
 * Integrations list with a network scan: a Bosch SHC controller proposal, a
 * gateway with two devices found behind it, and two selectable ESPHome-style
 * boards. Invented addresses (192.0.2.0/24, 198.51.100.0/24). The modal opens
 * from the page's Scan button.
 */
import { defineFixtures } from './_define'

function proposal(
  addonId: string,
  candidate: {
    stableId: string
    type: string
    suggestedName: string
    prefilledConfig: Record<string, unknown>
  },
  offer: Record<string, unknown>,
) {
  return {
    id: `${addonId}::${candidate.stableId}`,
    addonId,
    firstSeenAt: 1_700_000_000_000,
    lastSeenAt: 1_700_000_600_000,
    dismissed: false,
    candidate,
    addedAs: null,
    ...offer,
  }
}

const HIKVISION_ON = {
  kind: 'integration',
  integrationId: 'int_hikvision',
  name: 'Hikvision',
  enabled: true,
}
const GREE_OFF = { kind: 'integration', integrationId: 'int_gree', name: 'Gree', enabled: false }

const PROPOSALS = [
  proposal(
    'provider-esphome',
    {
      stableId: 'esp-kitchen',
      type: 'container',
      suggestedName: 'Kitchen board',
      prefilledConfig: { host: '192.0.2.10' },
    },
    { target: { kind: 'create', name: 'ESPHome' } },
  ),
  proposal(
    'provider-onvif',
    {
      stableId: 'onvif-192-0-2-61',
      type: 'camera',
      suggestedName: 'Network camera',
      prefilledConfig: { host: '192.0.2.61' },
    },
    {
      target: { kind: 'create', name: 'ONVIF' },
      addedAs: { deviceId: 12, name: 'Hall camera', integration: 'Hikvision' },
    },
  ),
  proposal(
    'provider-gree',
    {
      stableId: 'gree-bedroom',
      type: 'climate',
      suggestedName: 'Bedroom AC',
      prefilledConfig: { host: '192.0.2.31' },
    },
    { target: GREE_OFF },
  ),
]

const DISMISSED = [
  proposal(
    'provider-esphome',
    {
      stableId: 'esp-bench',
      type: 'container',
      suggestedName: 'Bench board',
      prefilledConfig: { host: '192.0.2.11' },
    },
    { dismissed: true, target: { kind: 'create', name: 'ESPHome' } },
  ),
]

export default defineFixtures({
  area: 'integrations',
  description: 'Integrations page with a Bosch SHC scan proposal',
  handlers: {
    'integrations.list': [
      {
        id: 'int_hikvision',
        addonId: 'provider-hikvision',
        name: 'Hikvision',
        enabled: true,
        processState: 'running',
      },
    ],
    'deviceManager.listAll': [],
    // Can be added, added by another integration, integration off; the dismissed ones are asked apart.
    'deviceManager.listDiscoveryProposals': (input: { dismissed?: boolean } | undefined) => ({
      proposals: input?.dismissed === true ? DISMISSED : PROPOSALS,
    }),
    // One proposal is added (the hub made its integration), the other is refused with a reason.
    'mut:deviceManager.adoptDevice': (input: { addonId: string }) =>
      input.addonId === 'provider-esphome'
        ? {
            id: 41,
            name: 'Kitchen board',
            integration: { id: 'int_esphome', name: 'ESPHome', created: true },
          }
        : {
            __error: 'The integration "Gree" is switched off. Turn it on, then add the device.',
          },
    'mut:deviceManager.discoverAllProviders': {
      groups: [
        {
          addonId: 'bosch-shc',
          label: 'Bosch SHC',
          error: null,
          candidates: [
            {
              stableId: 'bosch-shc:shc0123',
              type: 'gateway',
              suggestedName: 'Bosch SHC [lab]',
              prefilledConfig: { host: '192.0.2.20' },
              setupIntegration: true,
            },
          ],
        },
        {
          addonId: 'provider-hue',
          label: 'Hue',
          error: null,
          candidates: [
            {
              stableId: 'hue:bridge-1',
              type: 'gateway',
              suggestedName: 'Hue Bridge',
              prefilledConfig: { host: '192.0.2.41' },
              selectable: false,
            },
            {
              stableId: 'hue:lamp-hall',
              type: 'light',
              suggestedName: 'Hall lamp',
              prefilledConfig: {},
              parentStableId: 'hue:bridge-1',
            },
            {
              stableId: 'hue:lamp-desk',
              type: 'light',
              suggestedName: 'Desk lamp',
              prefilledConfig: {},
              parentStableId: 'hue:bridge-1',
            },
          ],
        },
        {
          addonId: 'provider-esphome',
          label: 'ESPHome',
          error: null,
          candidates: [
            {
              stableId: 'esphome:garage-node',
              type: 'sensor',
              suggestedName: 'garage-node',
              prefilledConfig: { host: '198.51.100.12' },
            },
            {
              stableId: 'esphome:attic-node',
              type: 'sensor',
              suggestedName: 'attic-node',
              prefilledConfig: { host: '198.51.100.13' },
            },
          ],
        },
        {
          addonId: 'provider-hikvision',
          label: 'Hikvision',
          error: null,
          candidates: [
            {
              stableId: 'host-192-0-2-62',
              type: 'camera',
              suggestedName: 'Yard camera',
              prefilledConfig: { host: '192.0.2.62' },
              alreadyOnboarded: true,
              onboardedDeviceId: 14,
              onboardedName: 'Yard',
              addedAs: { deviceId: 14, name: 'Yard', integration: 'ONVIF' },
              target: HIKVISION_ON,
            },
          ],
        },
        {
          addonId: 'provider-gree',
          label: 'Gree',
          error: null,
          candidates: [
            {
              stableId: 'gree:office',
              type: 'climate',
              suggestedName: 'Office AC',
              prefilledConfig: { host: '192.0.2.32' },
              addedAs: null,
              target: GREE_OFF,
            },
          ],
        },
      ],
    },
    'localNetwork.getScanSubnets': { subnets: ['198.51.100.0/24'] },
    'mut:localNetwork.setScanSubnets': (input: { subnets: string[] }) => ({
      subnets: input.subnets,
    }),
    'integrations.getAvailableTypes': [
      {
        addonId: 'bosch-shc',
        name: 'Bosch SHC',
        description: 'Smart Home Controller',
        iconUrl: null,
        color: 'primary',
        instanceMode: 'multiple',
        mode: 'account',
        discoveryMode: 'manual',
        kind: 'device-provider',
        brokerKind: null,
        supportsLocationImport: false,
        canTest: false,
        canAdd: true,
        existingInstances: [],
      },
    ],
    'auth.listLoginMethods': [],
  },
})
